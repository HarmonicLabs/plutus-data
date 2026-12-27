import { Data, isData } from "./Data";
import { DataConstr, constrNumberToCborTag } from "./DataConstr";
import { DataMap } from "./DataMap";
import { DataList } from "./DataList";
import { DataI } from "./DataI";
import { DataB } from "./DataB";
import { CborObj, CborArray, CborUInt, CborTag, CborMap, CborNegInt, CborBytes, CborString, Cbor } from "@harmoniclabs/cbor";
import { fromHex } from "@harmoniclabs/uint8array-utils";
import { getDataCborRef } from "./cborRef";

const minBigInt = BigInt("-18446744073709551616"); // -(2n ** 64n)
const maxBigInt = BigInt("18446744073709551615");  // (2n ** 64n) - 1n

export function dataToCborObj( data: Data ): CborObj 
{
    if(!(
        isData( data )
    )) throw new TypeError(
        "Invalid data; cannot convert to CBOR"
    );

    // decoded Data: the source bytes, as cardano-ledger keeps them
    const ref = getDataCborRef( data );
    if( ref ) return Cbor.parse( ref.toBuffer() );

    if( data instanceof DataConstr )
    {
        const constrNum = data.constr;

        const tag = constrNumberToCborTag( constrNum );

        let fields = new CborArray(
            data.fields.map( dataToCborObj ),
            {
                indefinite: data.fields.length > 0
            }
        );

        if( Number( tag ) === 102 )
        {
            /*
            Any alternatives, including those that don't fit in the above
            
            -> tag 102 followed by a list containing
                an unsigned integer for the actual alternative, 
                and then the arguments in a (nested!) list.
            */
            fields = new CborArray([
                new CborUInt( constrNum ),
                fields
            ]);
        }

        return new CborTag(
            tag,
            fields
        )
    }
    if( data instanceof DataMap )
    {
        return new CborMap(
            data.map.map( pair => {
                return {
                    k: dataToCborObj( pair.fst ),
                    v: dataToCborObj( pair.snd )
                }
            }),
            {
                // Plutus `encodeData (Map es)` writes a definite-length map
                indefinite: false
            }
        );
    }
    if( data instanceof DataList )
    {
        return new CborArray(
            data.list.map( dataToCborObj ),
            {
                indefinite: data.list.length > 0
            }
        );
    }
    if( data instanceof DataI )
    {
        const n = data.int;

        // beyond 64 bits: CBOR bignum (tag 2 / tag 3 with the magnitude bytes), as the ledger encodes them
        if( n < 0 )
        {
            return n >= minBigInt ?
                new CborNegInt( n ) :
                new CborNegInt( n, undefined, chunkedBytes( positiveIntegerToBytes( -BigInt(1) - n ) ) );
        }
        return n <= maxBigInt ?
            new CborUInt( n ) :
            new CborUInt( n, undefined, chunkedBytes( positiveIntegerToBytes( n ) ) );
    }
    if( data instanceof DataB )
    {
        // definite up to 64 bytes, else indefinite-length 64-byte chunks (`5f 5840 … ff`), as Plutus encodes them.
        return chunkedBytes( data.bytes );
    }

    throw new Error(
        "'dataToCborObj' did not match any possible Data constructor"
    );
}

/** Bytes as Plutus serialises them: definite up to 64 bytes, else indefinite-length 64-byte chunks (also for bignum magnitudes). */
function chunkedBytes( bytes: Uint8Array ): CborBytes
{
    if( bytes.length <= 64 ) return new CborBytes( bytes );

    const chunks: CborBytes[] = [];
    for( let ptr = 0; ptr < bytes.length; ptr += 64 )
        chunks.push( new CborBytes( bytes.slice( ptr, Math.min( bytes.length, ptr + 64 ) ) ) );
    return new CborBytes( chunks );
}

function positiveIntegerToBytes( n: bigint ): Uint8Array
{
    let hex = n.toString( 16 );
    if( hex.length % 2 === 1 ) hex = "0" + hex;
    return fromHex( hex );
}

/**
 * CBOR of `data`: the exact bytes it was decoded from when it came from
 * `dataFromCbor` / `dataFromCborObj` (see `cborRef`), the canonical
 * encoding otherwise (fields of a constructed value keep their own bytes)
 */
export function dataToCbor( data: Data ): Uint8Array
{
    if( isData( data ) )
    {
        const ref = getDataCborRef( data );
        if( ref ) return ref.toBuffer();
    }
    return Cbor.encode( dataToCborObj( data ) );
}