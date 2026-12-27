import * as XLSX from 'xlsx'
import * as fs from 'fs'

export function loadExcelsInPath(path:string, loadCallback:(path:string,file:string) => void):void {
    const result = []
    const basePaths = [path];
    let basePath:string = undefined;
    while( (basePath = basePaths.shift()) ) {
        for( const file of fs.readdirSync(basePath)) {
            if( fs.lstatSync(`${basePath}/${file}`).isDirectory() ) {
                basePaths.push(`${basePath}/${file}`);
                continue;
            }
            if( !file.endsWith(".xlsx") || file.startsWith("~") || file.startsWith('__') ) {
                continue;
            }
            
            loadCallback(basePath, file)
        }
    }
}

// "do." (dito) steht für den Inhalt der Zelle darüber. Ersetzt von oben nach unten, sodass auch Ketten aufgelöst werden.
// Zellen mit "gestrichen" werden dabei übersprungen. Liefert die Zellen mit "do.", über denen kein Inhalt steht
// (erste Inhaltszeile oder leere Zelle), diese bleiben unverändert.
export function resolveDitto(sheet:XLSX.WorkSheet, firstDataRow:number):string[] {
    const unresolved:string[] = [];
    if( !sheet['!ref'] ) {
        return unresolved;
    }
    const range = XLSX.utils.decode_range(sheet['!ref']);
    for( let c = range.s.c; c <= range.e.c; c++ ) {
        const column = XLSX.utils.encode_col(c);
        let above:XLSX.CellObject = undefined;
        for( let row = firstDataRow; row <= range.e.r+1; row++ ) {
            const value = sheet[column+row]?.v?.toString().trim().toLowerCase();
            if( value === 'gestrichen' ) {
                continue;
            }
            if( value === 'do.' ) {
                if( above?.v?.toString() ) {
                    sheet[column+row] = {...above};
                }
                else {
                    unresolved.push(column+row);
                }
            }
            above = sheet[column+row];
        }
    }
    return unresolved;
}

export class TableLoader {
    private colMap:Map<string,string> = new Map();

    constructor(private sheet:XLSX.WorkSheet) {
        if( sheet ) {
            for( let col='A'; col <= 'Z'; col=String.fromCharCode(col.charCodeAt(0) + 1) ) {
                const header = this.sheet[col+'1'];
                if( header ) {
                    this.colMap.set(header.v.toString().toLowerCase(), col);
                }
                else {
                    break;
                }
            }
        }
    }

    readString(colName:string, row:number):string {
        const col = this.colMap.get(colName.toLowerCase());
        if( !col ) {
            throw new Error("Unknown column name "+colName);
        }
        const cell = this.sheet[col+row];
        if( cell ) {
            return cell.v.toString();
        }
        return '';
    }

    readOptionalString(colName:string, row:number, defaultValue:string):string {
        const col = this.colMap.get(colName.toLowerCase());
        if( !col ) {
            return defaultValue
        }
        const cell = this.sheet[col+row];
        if( cell ) {
            return cell.v.toString();
        }
        return defaultValue;
    }

    readBoolean(colName:string, row:number):boolean {
        const value = this.readString(colName, row)
        return value.toLocaleLowerCase() === 'x'
    }

    readOptionalBoolean(colName:string, row:number, defaultValue:boolean):boolean {
        const value = this.readOptionalString(colName, row, defaultValue ? 'x' : '')

        return value.toLocaleLowerCase() === 'x'
    }
    
    readNumber(colName:string, row:number):number {
        const col = this.colMap.get(colName.toLowerCase());
        if( !col ) {
            throw new Error("Unknown column name "+colName);
        }
        const cell = this.sheet[col+row];
        if( cell ) {
            return cell.v;
        }
        return null;
    }

    readOptionalNumber(colName:string, row:number):number {
        const col = this.colMap.get(colName.toLowerCase());
        if( !col ) {
            return null
        }
        const cell = this.sheet[col+row];
        if( cell ) {
            return cell.v;
        }
        return null;
    }

    hasColumn(colName:string):boolean {
        return this.colMap.has(colName.toLowerCase());
    }
}
