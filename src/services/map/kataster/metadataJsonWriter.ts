import * as fs from 'fs'
import * as path from 'path'
import * as wkt from 'wkt'
import * as mapReader from '#kataster/mapReader'
import * as mutterrolle from '#kataster/mutterrolle'
import * as gemeindeType from '#kataster/gemeindeType'
import * as database from '#utils/database'
import * as infoReader from '#kataster/infoReader'
import * as haeuserbuchReader from '#kataster/haeuserbuchReader'
import * as metadataFragments from '#kataster/metadataFragments'
import { consola } from 'consola'

const katasterPath = process.env.KATASTER_PATH

type InfoExport = {
    t:string // typ
    a:any // attributes
}

function writeMetadataJson(fileName:string, data:any) {
    const dir = katasterPath+"/out_metadata";
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dir+"/"+fileName, metadataFragments.serializeMetadata(data));
}

function roundCoords(coords:number[]) {
    return coords?.map(c => Math.round(c*10000)/10000);
}

type AdminExport = {
    f:FlurExport[], // Fluren
    g:GemeindeExport[], // Gemeinden
    b:BuergermeistereiExport[], // Buergermeistereien
    k:KreisExport[] // Kreise
}

type BuergermeistereiExport = {
    i:string, // id
    n:string, // name
    k:string, // kreis
    a:InfoExport[] // Infos
}

type KreisExport = {
    i:string, // id
    n:string, // name
    a:InfoExport[] //
}

type GemeindeExport = {
    b:string, // Buergermeisterei
    n:string, // name
    i:string, // id
    qv:string, // quelle vermessung
    qb:string, // quelle flurbuch
    qm:string, // quelle mutterrollen
    qg:string, // quelle gueterverzeichnis
    bb:number[], // bbox
    a:InfoExport[], // Infos
    hb:boolean
}

type FlurExport = {
    g:string, // Gemeinde
    n:number, // Nr
    name:string,
    qmap:string,
    box:number[],
    lt:string
}

export async function writeMetadataAdminJson(kreise:gemeindeType.Kreis[], bgmstr:gemeindeType.Buergermeisterei[], gemeinden:gemeindeType.GemeindeId[], fluren:gemeindeType.Flur[]) {
    const info = await infoReader.readAll();

    const gemeindenExport = await generateGemeindeJsonExport(gemeinden,info);
    const bgmstrExport = await generateBuergermeistereiJsonExport(bgmstr, info);
    const kreiseExport = await generateKreisJsonExport(kreise,info);
    const flurenExport = await generateMetadataFlurenExport(fluren);

    const adminExport = {
        f: flurenExport,
        g: gemeindenExport,
        b: bgmstrExport,
        k: kreiseExport
    } as AdminExport;

    writeMetadataJson("admin.json", adminExport);
    return adminExport;
}

export async function generateBuergermeistereiJsonExport(buergermeistereien:gemeindeType.Buergermeisterei[], infos:infoReader.Info[]):Promise<BuergermeistereiExport[]> {
    let out:BuergermeistereiExport[] = [];
    for( const b of buergermeistereien ) {
        if( !b.isPartsDone() ) {
            continue;
        }
        out.push({
            k: b.getKreis().getId(),
            n: b.getName(),
            i: b.getId(),
            a: infos.filter(i => i.matches(b.getKreis(),b,null,null,null)).map(i => mapInfo(null, i))
        })
    }

    out.sort((a,b) => {
        let diff = a.k.localeCompare(b.k);
        if( diff != 0 ) {
            return diff;
        }
        return a.n.localeCompare(b.n);
    });

    return out;
}

export async function generateKreisJsonExport(kreise:gemeindeType.Kreis[], infos:infoReader.Info[]):Promise<KreisExport[]> {
    let out:KreisExport[] = [];
    for( const k of kreise ) {
        if( !k.isPartsDone() ) {
            continue;
        }
        out.push({
            n: k.getName(),
            i: k.getId(),
            a: infos.filter(i => i.matches(k,null,null,null,null)).map(i => mapInfo(null, i))
        })
    }

    out.sort((a,b) => {
        return a.n.localeCompare(b.n);
    });

    return out;
}

export async function generateGemeindeJsonExport(gemeinde:gemeindeType.GemeindeId[], infos:infoReader.Info[]):Promise<GemeindeExport[]> {
    const bboxes = new Map<string,number[]>();
    const result = await database.getClient().query({
        text: "SELECT gemeinde,ST_ASTEXT(ST_TRANSFORM(ST_SETSRID(ST_EXTENT(the_geom),7416),4326)) as bbox FROM kataster_gen_areas GROUP BY gemeinde"
    })
    for( const r of result.rows ) {
        const bbox = wkt.parse(r.bbox);
        bboxes.set(r.gemeinde, bbox.coordinates[0].map(c => roundCoords(c)));
    }

    const gemeindeSorted = [...gemeinde];
    gemeindeSorted.sort((a,b) => {
        let diff = a.getParent().getKreis().getName().localeCompare(b.getParent().getKreis().getName());
        if( diff != 0 ) {
            return diff;
        }
        diff = a.getParent().getName().localeCompare(b.getParent().getName());
        if( diff != 0 ) {
            return diff;
        }
        return a.getName().localeCompare(b.getName());
    });

    let out:GemeindeExport[] = [];
    for( const g of gemeindeSorted ) {
        if( !g.isPartsDone() ) {
            continue;
        }
        const box = bboxes.get(g.getId())
        out.push({
            b: g.getParent().getId(),
            n: g.getName(),
            i: g.getId(),
            qv: g.getQuelleVermessung(),
            qb: g.getQuelleFlurbuch(),
            qm: g.getQuelleMutterrollen(),
            qg: g.getQuelleGueterverzeichnis(),
            bb: box,
            a: infos.filter(i => i.matches(g.getParent().getKreis(),g.getParent(),g,null,null)).map(i => mapInfo(g, i)),
            hb: haeuserbuchReader.loadHaeuserbuchByGemeinde(g) != null
        })
    }

    return out;
}

export async function generateMetadataFlurenExport(flure:gemeindeType.Flur[]):Promise<FlurExport[]> {
    const bboxes = new Map<string,number[]>();
    const result = await database.getClient().query({
        text: "SELECT gemeinde,flur,ST_ASTEXT(ST_TRANSFORM(ST_SETSRID(ST_EXTENT(the_geom),7416),4326)) as bbox FROM kataster_gen_areas GROUP BY gemeinde,flur"
    })
    for( const r of result.rows ) {
        const bbox = wkt.parse(r.bbox);
        bboxes.set(r.gemeinde+"#"+r.flur, bbox.coordinates[0].map(c => roundCoords(c)));
    }

    let out:FlurExport[] = [];
    for( const f of flure ) {
        if( !f.isDone() ) {
            continue;
        }
        const box = bboxes.get(f.getGemeinde().getId()+"#"+f.getId())
        out.push({
            g: f.getGemeinde().getId(),
            n: f.getId(),
            name: f.getName(),
            qmap: f.getQuelleKarte(),
            box: box,
            lt: f.getLegalText()
        })
    }

    out.sort((a,b) => {
        let gemA = gemeindeType.forId(a.g);
        let gemB = gemeindeType.forId(b.g);
        let diff = gemA.getParent().getKreis().getName().localeCompare(gemB.getParent().getKreis().getName());
        if( diff != 0 ) {
            return diff;
        }
        diff = gemA.getParent().getName().localeCompare(gemB.getParent().getName());
        if( diff != 0 ) {
            return diff;
        }
        diff = gemA.getName().localeCompare(gemB.getName());
        if( diff != 0 ) {
            return diff;
        }
        return a.n-b.n;
    });

    return out;
}

type BezeichnungExport = {
    g:string,
    f:number,
    n:string,
    t:number,
    l:number[]
}

export async function writeMetadataBezeichnungenJson(bezeichnungen:mapReader.Bezeichnung[],strassen:mapReader.Strasse[], buildings:mapReader.Building[]) {
    let out:BezeichnungExport[] = [];
    for( const b of bezeichnungen ) {
        if( b.gemeinde.getFlur(b.flur) == null ) {
            consola.error(`Unbekannte Flur ${b.flur} in Gemeinde ${b.gemeinde.getId()} gefunden beim Schreiben der Bezeichnung '${b.name}'`);
            continue;
        }
        if( !b.gemeinde.getFlur(b.flur).isDone() || b.location[0] == 0 || b.location[1] == 0 ) {
            continue;
        }
        out.push({
            g: b.gemeinde.getId(),
            f: b.flur,
            n: b.name,
            t: b.type,
            l: roundCoords(b.location)
        })
    }

    for( const s of strassen ) {
        // Ignore streets and field roads, keep water/names
        if( s.type == null || s.type == 3 ) {
            continue;
        }
        if( (s.flur != null && !s.gemeinde.getFlur(s.flur).isDone()) || s.location[0] == 0 || s.location[1] == 0 ) {
            continue;
        }
        out.push({
            g: s.gemeinde.getId(),
            f: s.flur,
            n: s.name,
            t: s.type+100,
            l: roundCoords(s.location)
        })
    }

    for( const b of buildings ) {
        if( (b.flur != null && !b.gemeinde.getFlur(b.flur).isDone()) || b.location[0] == 0 || b.location[1] == 0 ) {
            continue;
        }
        out.push({
            g: b.gemeinde.getId(),
            f: b.flur,
            n: b.bezeichnung,
            t: 50,
            l: roundCoords(b.location)
        })
    }

    writeMetadataJson("bezeichnungen.json", out);
    return out;
}

type EigentuemerExport = {
    id:string,
    n:string
}

export async function writeMutterrollenEigentuemer(eigentuemer:mutterrolle.Mutterrolle[]) {
    const out = {};

    for( const e of eigentuemer ) {
        if( !out[e.gemeinde.getId()] ) {
            out[e.gemeinde.getId()] = [];
        }
        out[e.gemeinde.getId()].push({
            id:e.artikelNr,
            n:e.name
        }) as EigentuemerExport;
    }
    writeMetadataJson("eigentuemer.json", out);
    return out;
}

type MutterrolleRowExport = {
    f:number, // flurNr
    a:string, // flaeche
    k:string, // klasse
    t:string, // kulturart
    l:string, // lage
    p:string, // parzelle
    e:string, // reinertrag
    x:number[] // coords
}

type MutterrolleExport = {
    n:string,
    r:MutterrolleRowExport[],
    u:MutterrolleRowExport[] // unterflaechen (z.B. Haeuser auf Parzellen anderer Eigentuemer)
}

export async function writeMutterrollen(gemeinde:gemeindeType.GemeindeId, mutterrollen:mutterrolle.Mutterrolle[]) {
    const out = {};

    for( const e of mutterrollen ) {
        const mapRow = (row:{flurNr:number, flaeche:string, klasse:string, kulturart:string, lage:string, parzelle:string, reinertrag:string, location:number[]}):MutterrolleRowExport => {
            return {f:row.flurNr, a:row.flaeche, k:row.klasse, t:row.kulturart, l:row.lage, p:row.parzelle, e:gemeinde.isExportReinertrag() ? row.reinertrag : null, x:roundCoords(row.location)}
        };
        out[e.artikelNr] = {
            n:e.name,
            r:e.rows.map(mapRow),
            u:e.subareas.map(mapRow)
        } as MutterrolleExport;
    }
    writeMetadataJson("mutterrollen_"+gemeinde.getId()+".json", out);
    return out;
}

type ParzelleBuildingExport = {
    b:string, // Bezeichnung
    n:string, // hnr
    t:string // typ
}

type SubAreaExport = {
    e:string, // eigentuemer
    a:string, // mutterrolle (artikel)
    t:string, // typ
    k:string, // klasse
    f:string, // flaeche
    r:string // reinertrag
}

type ParzelleExport = {
    n:string, // nr
    f:string, // flaeche
    r:string, // reinertrag
    e:string, // eigentuemer
    a:string, // mutterrolle (artikel)
    k:string, // klasse
    l:string, // lage,
    t:string, // typ
    p:number[],// position
    i:InfoExport[], // infos
    b:ParzelleBuildingExport[], // buildings
    u:SubAreaExport[] // unterflaechen
}

export async function writeMetadataParzellen(gemeinde:gemeindeType.GemeindeId, flur:number, parzellen:mapReader.Parzelle[], ownerNames?:Map<string,string>) {
    const out = [];

    for( const e of parzellen ) {
        const info = e.getInfo();
        const infoExport = info.map(i => mapInfo(gemeinde, i)).filter(i => i != null);

        out.push({
            n:e.nr,
            r:gemeinde.isExportReinertrag() ? e.reinertrag : null,
            f:e.flaeche,
            e:e.eigentuemer,
            a:e.mutterrolle,
            k:e.klasse,
            l:e.lage,
            t:e.typ,
            i:infoExport,
            p:roundCoords(e.location),
            b: e.buildings != null ? e.buildings.map(b => {return {b:b.bezeichnung, n:b.hnr, t:b.typ} as ParzelleBuildingExport}) : null,
            u: (e.subareas ?? []).map(sa => {
                return {
                    e:(sa.mutterrolle ? ownerNames?.get(sa.mutterrolle) : null) || sa.eigentuemer, // Name der Mutterrolle (Master/DB) vor Flurbuch-Name
                    a:sa.mutterrolle,
                    t:sa.typPlain,
                    k:sa.klasse,
                    f:sa.flaeche,
                    r:gemeinde.isExportReinertrag() ? sa.reinertrag : null
                } as SubAreaExport
            })
        } as ParzelleExport);
    }
    writeMetadataJson("parzellen_"+gemeinde.getId()+"_"+flur+".json", out);
    return out;
}

function mapInfo(gemeinde:gemeindeType.GemeindeId, info:infoReader.Info):InfoExport {
    if( info instanceof infoReader.WikipediaInfo ) {
        return {
            t:info.type,
            a:{page:info.page}
        };
    }
    else if( info instanceof infoReader.CommonInfo ) {
        return {
            t:info.type,
            a:{t:info.info, s:info.source, u:info.url}
        }
    }
    else if( info instanceof infoReader.HaeuserbuchInfo ) {
        return {
            t:info.type,
            a:{
                g:info.gemeinde.getId() == gemeinde?.getId() ? null : info.gemeinde.getId(),
                x:info.id
            }
        }
    }
    return null;
}

type HaeuserbuchExport = {
    b:HaeuserbuchBuildingExport[], // buildings
    t:HaeuserbuchStreetExport[], // streets
    q:string, // quelle
    u:string, // url
    s:HaeuserbuchSourceExport[] // sources
}

type HaeuserbuchSourceExport = {
    i:string, // id
    o:string, // signatureOld
    s:string, // signatureNew
    a:string, // archive
    n:string, // name
}

type HaeuserbuchInfoExport = {
    t:number,  // type
    x:string,  // text
    s:string[] // sources
}

type HaeuserbuchYearInfoExport = {
    y:string, // year
    x:string, // text
    s:string[] // sources
}

type HaeuserbuchBuildingExport = {
    i:string, // id
    n:string, // number
    o:string, // oldNumber
    s:string, // street
    f:HaeuserbuchInfoExport, // flur
    b:HaeuserbuchInfoExport[], // infos
    e:HaeuserbuchYearInfoExport[], // ownerList
    a:HaeuserbuchYearInfoExport[], // additionalInfos
    l:number[] // location
}

type HaeuserbuchStreetExport = {
    i:string, // id
    n:string, // name
    b:HaeuserbuchYearInfoExport[], // infos
}

function avgLocation(locations:number[][]):number[] {
    if( !locations || locations.length == 0 ) {
        return null
    }

    const result:number[] = [0,0]
    for( const l of locations ) {
        result[0] += l[0]
        result[1] += l[1]
    }

    return [result[0]/locations.length, result[1]/locations.length]
}

function createHaeuserbuchIdLocationList(parzellen:mapReader.Parzelle[]):Map<string,number[][]> {
    const result = new Map<string,number[][]>()

    for( const parzelle of parzellen ) {
        for( const info of parzelle.getInfo().filter(i => i.type == 'haeuserbuch').map(i => i as infoReader.HaeuserbuchInfo) ) {
            if( result.has(info.id) ) {
                result.get(info.id).push(parzelle.location)
            }
            else {
                result.set(info.id, [parzelle.location])
            }
        }
    }

    return result
}

export async function writeMetadataHaeuserbuch(gemeinde:gemeindeType.GemeindeId, parzellen:mapReader.Parzelle[]) {
    const hb = haeuserbuchReader.loadHaeuserbuchByGemeinde(gemeinde)
    if( !hb || hb.streets.length == 0 ) {
        return null
    }

    const idLocationMap = createHaeuserbuchIdLocationList(parzellen)
    
    const out = {
        b:[],
        q:null,
        u:null,
        s:[],
        t:[]
    } as HaeuserbuchExport

    if( gemeinde.getId() == gemeindeType.DORTMUND.getId() ) {
        // Hardcoded for now. Will be refactored once a second 'Häuserbuch' is being integrated
        out.q = 'Dortmunder Häuserbuch, Robert von den Berken, 1927'
        out.u = 'https://nbn-resolving.org/urn:nbn:de:hbz:6:1-8118'
    }

    for( const street of hb.streets ) {
        for(const building of street.buildings) {
            out.b.push({
                i:building.id,
                n:building.number,
                o:building.oldNumber,
                s:building.street,
                f:mapHaeuserbuchInfo(hb, building.flur),
                b:building.infos.map(i => mapHaeuserbuchInfo(hb, i)),
                e:building.ownerList.map(i => mapHaeuserbuchYearInfo(hb, i)),
                a:building.additionalInfos.map(i => mapHaeuserbuchYearInfo(hb, i)),
                l:avgLocation(idLocationMap.get(building.id))
            } as HaeuserbuchBuildingExport)
        }
        
        out.t.push({
            i:street.name,
            n:street.name,
            b:street.infos.map(i => mapHaeuserbuchYearInfo(hb, i)),
        } as HaeuserbuchStreetExport)
    }
    for( const source of hb.sources.values() ) {
        out.s.push({
            i:source.id,
            o:source.signatureOld,
            s:source.signatureNew,
            a:source.archive,
            n:source.name
        })
    }
   
    writeMetadataJson("haeuserbuch_"+gemeinde.getId()+".json", out);
    return out;
}

function mapHaeuserbuchInfo(hb:haeuserbuchReader.Haeuserbuch, info:haeuserbuchReader.BuildingInfo):HaeuserbuchInfoExport {
    if( !info ) {
        return null
    }
    return {t:info.type, x:info.text, s:info.sources.filter(s => hb.sources.has(s))}
}

function mapHaeuserbuchYearInfo(hb:haeuserbuchReader.Haeuserbuch, info:haeuserbuchReader.BuildingYearInfo):HaeuserbuchYearInfoExport {
    if( !info ) {
        return null
    }
    return {y:info.year?.getText(), x:info.text, s:info.sources.filter(s => hb.sources.has(s))}
}

type AllParzellenExport = {
    n:string, // nr
    a:string, // mutterrolle (artikel)
    p:number[]// position
}

export async function writeMetadataAllParzellen(parzellen:mapReader.Parzelle[]) {
    const out = {};

    for( const e of parzellen ) {
        if( !out[e.gemeinde.getId()] ) {
            out[e.gemeinde.getId()] = {}
        }
        if( !out[e.gemeinde.getId()][e.flur] ) {
            out[e.gemeinde.getId()][e.flur] = []
        }
        out[e.gemeinde.getId()][e.flur].push({
            n:e.nr,
            a:e.mutterrolle,
            p:roundCoords(e.location)
        } as AllParzellenExport);
    }
    writeMetadataJson("allparzellen.json", out);
    return out;
}

function kreisFragmentDir(kreis:string):string {
    if( !katasterPath ) {
        throw new Error("KATASTER_PATH ist nicht gesetzt");
    }
    const base = path.resolve(katasterPath, metadataFragments.METADATA_FRAGMENT_FOLDER);
    const dir = path.resolve(base, kreis);
    if( path.dirname(dir) !== base ) {
        throw new Error(`Der Ordner für den Kreis "${kreis}" liegt nicht in ${base}`);
    }
    return dir;
}

// Removes the files of the known families (regular files only) that are not in keep
function removeOwnedFiles(dir:string, keep:Set<string>):void {
    for( const entry of fs.readdirSync(dir, { withFileTypes: true }) ) {
        if( entry.isFile() && !keep.has(entry.name) && metadataFragments.isOwnedFragmentFile(entry.name) ) {
            fs.rmSync(path.join(dir, entry.name));
        }
    }
}

// Writes the fragment files of one Kreis and the manifest. Files of the known families that are no longer
// produced are removed; nothing outside out_metadata_kreise/<kreis> is touched.
export function writeKreisFragments(kreis:string, admin:metadataFragments.LegacyExports['admin'], files:Map<string,string>):{ files:number } {
    const dir = kreisFragmentDir(kreis);
    fs.mkdirSync(dir, { recursive: true });

    const bytes = new Map<string,Buffer>();
    files.forEach((content, name) => bytes.set(name, Buffer.from(content, 'utf8')));
    const manifest = Buffer.from(metadataFragments.serializeMetadata(metadataFragments.buildFragmentManifest(kreis, admin, bytes)), 'utf8');

    // The old manifest goes first and the new one is written last: an interrupted run leaves no manifest
    // that claims files that do not match
    fs.rmSync(path.join(dir, metadataFragments.FRAGMENT_MANIFEST_FILE), { force: true });
    removeOwnedFiles(dir, new Set(bytes.keys()));
    bytes.forEach((content, name) => fs.writeFileSync(path.join(dir, name), content));
    fs.writeFileSync(path.join(dir, metadataFragments.FRAGMENT_MANIFEST_FILE), manifest);
    return { files: bytes.size + 1 };
}

// A Kreis without fragments: removes its files and manifest, and the directory if nothing foreign is left in it
export function removeKreisFragments(kreis:string):void {
    const dir = kreisFragmentDir(kreis);
    if( !fs.existsSync(dir) ) {
        return;
    }
    removeOwnedFiles(dir, new Set());
    if( fs.readdirSync(dir).length == 0 ) {
        fs.rmdirSync(dir);
    }
    consola.info(`Kreis ${kreis}: alte Fragmente entfernt.`);
}
