import * as mapReader from '#services/map/kataster/mapReader';
import * as mapWriter from '#services/map/kataster/mapWriter';
import * as metadataJsonWriter from '#services/map/kataster/metadataJsonWriter';
import * as metadataFragments from '#kataster/metadataFragments';
import * as kreisFragmentWriter from '#kataster/kreisFragmentWriter';
import * as pointCalculator from '#services/map/kataster/pointCalculator'
import {AbsolutePointDescriptor, PointDescriptor, MultiWayPointDescriptor, PointType} from '#services/map/kataster/pointDescriptors'
import * as parzellenReader from '#services/map/kataster/parzellenReader'
import * as netReader from '#services/map/kataster/netReader'
import * as gemeindeType from '#services/map/kataster/gemeindeType'
import { findPrefixClashes } from '#services/map/kataster/areaFid';
import * as tileTables from '#services/map/kataster/tileTables'
import * as mutterrolle from '#services/map/kataster/mutterrolle'
import { generateUrkatasterInfo } from '#services/map/kataster/urkatasterInfoGenerator';
import * as assembleRun from '#services/publish/merge/assembleRun'
import { consola } from 'consola';
import { createRawDataReader } from './rawDataReader.js';

function calculateAreas(registry:parzellenReader.ParzellenRegistry, points:Map<String,PointDescriptor>):mapWriter.CalculatedArea[] {
    const calculatedAreas:mapWriter.CalculatedArea[] = [];
    for( const p of registry.all() ) {
        for( const a of p.area ) {
            const c = new mapWriter.CalculatedArea(p.gemeinde, p.flur, p.nr);
            c.validFrom = p.validFrom;
            c.validTill = p.validTill;
            c.typ = a.type == parzellenReader.AreaTyp.Default ? p.typ : a.type;
            c.fortschreibung = p.changeset

            for( const ring of a.rings ) {
                const ringPoints = [];
                for( const point of ring.points ) {
                    const absolutePoint = points.get(point.id);
                    if( !absolutePoint || !absolutePoint.isAbsolute() ) {
                        consola.warn("Fehlender Punkt in Parzellenberechnung", p.id());
                        continue;
                    }
                    ringPoints.push(absolutePoint);
                }
                c.rings.push(ringPoints);
            }

            if( (a.type == parzellenReader.AreaTyp.Default) && c.typ != a.type ) {
                const c2 = new mapWriter.CalculatedArea(p.gemeinde, p.flur, p.nr);
                c2.validFrom = p.validFrom;
                c2.validTill = p.validTill;
                c2.typ = parzellenReader.AreaTyp.Default;
                c2.rings = c.rings;
                c2.fortschreibung = p.changeset
                calculatedAreas.push(c2);
            }

            calculatedAreas.push(c);
        }
    }
    return calculatedAreas;
}

function calculateFluren(net:netReader.NetPoints, points:Map<String,PointDescriptor>):mapWriter.CalculatedFlur[] {
    const calculatedAreas:mapWriter.CalculatedFlur[] = [];
    for( const p of net.flure ) {
        const result:PointDescriptor[] = []
        
        for( const point of p[1] ) {
            if( point == null ) {
                continue;
            }
            const absolutePoint = points.get(point.id);
            if( !absolutePoint || !absolutePoint.isAbsolute() ) {
                consola.warn("Fehlender Punkt in Flurberechnung", p[0]);
                continue;
            }
            result.push(absolutePoint);
            
        }
        const c = new mapWriter.CalculatedFlur(p[0], result);
        calculatedAreas.push(c);
    }
    return calculatedAreas;
}

function calculateBuildings(registry:parzellenReader.ParzellenRegistry, points:Map<String,PointDescriptor>):mapWriter.CalculatedBuilding[] {
    const calculatedBuildings:mapWriter.CalculatedBuilding[] = [];
    for( const p of registry.all() ) {
        for( const a of p.gebaeude ) {
            const c = new mapWriter.CalculatedBuilding(p.gemeinde, p.flur, p.nr,a.bezeichnung, a.typ, optimizeHnr(a.hnr));
            c.validFrom = p.validFrom;
            c.validTill = p.validTill;
            c.fortschreibung = p.changeset

            for( const point of a.points ) {
                const absolutePoint = points.get(point.id);
                if( !absolutePoint || !absolutePoint.isAbsolute() ) {
                    consola.warn("Fehlender Punkt in Gebäudeberechnung", p.id());
                    continue;
                }
                c.points.push(absolutePoint);
            }

            calculatedBuildings.push(c);
        }
    }
    return calculatedBuildings;
}

export function optimizeHnr(hnr:string) {
    if( !hnr ) {
        return hnr;
    }

    hnr = hnr.split(' 1/2').join('½');
    hnr = hnr.split(' 1/3').join('⅓');
    hnr = hnr.split(' 2/3').join('⅔');
    hnr = hnr.split(' 1/4').join('¼');
    hnr = hnr.split(' 3/4').join('¾');
    hnr = hnr.split(' 1/8').join('⅛');

    return hnr;
}

async function doWritePoints(points:Map<string,PointDescriptor>, onlyGemeinde:gemeindeType.GemeindeId, onlyNetPoints:boolean):Promise<void> {
    const toBeWritten:PointDescriptor[] = [];
    for( const p of points.values() ) {
        if( onlyGemeinde != null && (p.gemeinde == null || p.gemeinde.getId() != onlyGemeinde.getId()) ) {
            continue;
        }
        if( onlyNetPoints && p.type != PointType.NET && p.type != PointType.NET_MERIDIAN && p.type != PointType.HELPER ) {
            continue
        }
        if( p.isAbsolute()) {
            toBeWritten.push(p);
        }
        else {
            consola.warn(`Punkt ${p.id} wurde nicht berechnet`);
        }
    }
    await mapWriter.writePoints(toBeWritten);
    consola.success(toBeWritten.length+" Punkte geschrieben")
}

function calculateNet(net:netReader.NetPoints):Map<string,PointDescriptor> {
    const points:Map<string, PointDescriptor> = new Map(net.points)
    
    solveLocalCoordinateSystems(points)

    if( !calculatePoints(points, true) ) {
        consola.warn("Exakte Berechnung des Netzes nicht möglich")
        if(!calculatePoints(points, false)) {
            consola.error("Konnte Netzpunkte nicht vollständig berechnen")
        }
    }

    return points;
}

export async function generateMetadata(options:{ legacy?:boolean } = {}) {
    metadataJsonWriter.setLegacyOutput(!!options.legacy);
    await mapWriter.ensureGemeindeZoomSchema();
    await mapWriter.cleanupMetadata();

    consola.start("Schreibe Admin-Metadaten (DB)");
    await mapWriter.writeMetadataFluren(gemeindeType.FLURE);
    await mapWriter.writeMetadataGemeinden(gemeindeType.GEMEINDEN.filter(g => g.isPartsDone()));
    await mapWriter.writeMetadataBuergermeistereien(gemeindeType.BUERGERMEISTEREIEN.filter(b => b.isPartsDone()));
    await mapWriter.writeMetadataKreise(gemeindeType.KREISE.filter(k => k.isPartsDone()));

    consola.start("Erzeuge Admin-Flächen")
    await mapWriter.generateAdminAreas()
    
    consola.start("Schreibe Admin-Metadaten (JSON)");
    const adminExport = await metadataJsonWriter.writeMetadataAdminJson(gemeindeType.KREISE, gemeindeType.BUERGERMEISTEREIEN, gemeindeType.GEMEINDEN, gemeindeType.FLURE);

    consola.start("Schreibe Bezeichnungen (JSON)");
    const bezeichnungen = await mapReader.readBezeichnungen();
    const strassen = await mapReader.readStrassen();
    const buildings = await mapReader.readImportantBuildings();
    const bezeichnungenExport = await metadataJsonWriter.writeMetadataBezeichnungenJson(bezeichnungen,strassen, buildings);

    consola.start("Schreibe Mutterrollen (JSON)");

    const allMutterrollen:mutterrolle.Mutterrolle[] = [];
    const perGemeinde:metadataFragments.PerGemeindeExports = { parzellen: [], mutterrollen: new Map(), haeuserbuch: new Map() };
    for( const gemeinde of gemeindeType.GEMEINDEN ) {
        const registry = gemeinde.getFlure().some(flur => flur.isDone()) ? await parzellenReader.readParzellen(gemeinde) : undefined;
        const mutterrollen = await mutterrolle.getAllMutterrollen(gemeinde, registry);
        allMutterrollen.push(...mutterrollen);
        if( mutterrollen.length > 0 ) {
            perGemeinde.mutterrollen.set(gemeinde.getId(), await metadataJsonWriter.writeMutterrollen(gemeinde, mutterrollen));
        }
        else if( gemeinde.isPartsDone() ) {
            consola.warn("Mutterrolle für Gemeinde "+gemeinde.getId()+" erwartet, aber keine Daten vorhanden. Überspringe.");
        }
    }

    consola.start("Schreibe alle Eigentümer (JSON)");
    const eigentuemer = mutterrolle.mergeEigentuemer(await mutterrolle.getAllEigentuemer(), allMutterrollen);
    checkEigentuemerComplete(eigentuemer);
    const eigentuemerExport = await metadataJsonWriter.writeMutterrollenEigentuemer(eigentuemer);

    const allParzellen:mapReader.Parzelle[] = []
    consola.start("Schreibe Parzellen pro Gemeinde (JSON)");
    for( const gemeinde of gemeindeType.GEMEINDEN ) {
        if( !gemeinde.getFlure().some(flur => flur.isDone()) ) {
            continue;
        }
        const registry = await parzellenReader.readParzellen(gemeinde);
        const ownerNames = new Map(allMutterrollen.filter(m => m.gemeinde.getId() == gemeinde.getId()).map(m => [m.artikelNr, m.name] as [string,string]));
        for( const flur of gemeinde.getFlure() ) {
            if( flur.isDone() ) {
                const parzellen = await mapReader.readParzellen(gemeinde, flur.getId(), registry);
                allParzellen.push(...parzellen)
                perGemeinde.parzellen.push({ gemeinde: gemeinde.getId(), flur: flur.getId(), data: await metadataJsonWriter.writeMetadataParzellen(gemeinde, flur.getId(), parzellen, ownerNames) });
            }
        }
    }

    consola.start("Schreibe Häuserbücher pro Gemeinde (JSON)");
    for( const gemeinde of gemeindeType.GEMEINDEN ) {
        if( gemeinde.isPartsDone() ) {
            const haeuserbuch = await metadataJsonWriter.writeMetadataHaeuserbuch(gemeinde, allParzellen)
            if( haeuserbuch != null ) {
                perGemeinde.haeuserbuch.set(gemeinde.getId(), haeuserbuch)
            }
        }
    }

    consola.start("Schreibe alle Parzellen (JSON)");
    const allParzellenExport = await metadataJsonWriter.writeMetadataAllParzellen(allParzellen)

    // An interrupted run must not leave an index that does not match the fragments
    assembleRun.removeLocalIndex(process.env.KATASTER_PATH)
    try {
        writeMetadataFragments({ admin: adminExport, allparzellen: allParzellenExport, eigentuemer: eigentuemerExport, bezeichnungen: bezeichnungenExport }, perGemeinde)
    }
    catch( e ) {
        consola.error("Die Metadaten-Fragmente konnten nicht geschrieben werden.")
        throw e
    }
    const index = await assembleRun.writeLocalIndex(process.env.KATASTER_PATH)
    consola.success(`index.json für ${index.kreise.length} Kreis(e) geschrieben`)
}

function writeMetadataFragments(legacy:metadataFragments.LegacyExports, perGemeinde:metadataFragments.PerGemeindeExports):void {
    consola.start("Schreibe Metadaten-Fragmente pro Kreis")
    let kreise = 0
    let files = 0
    const written = new Set<string>()
    for( const kreis of metadataFragments.kreisIdsOf(legacy.admin) ) {
        const admin = metadataFragments.splitAdminByKreis(legacy.admin, kreis)
        if( admin.g.length == 0 ) {
            consola.warn(`Kreis ${kreis}: keine Daten in der lokalen Datenbank, es werden keine Fragmente geschrieben.`)
            continue
        }
        const missing = metadataFragments.gemeindenWithoutBox(legacy.admin, kreis)
        if( missing.length > 0 ) {
            consola.warn(`Kreis ${kreis}: Gemeinden ohne Daten in der lokalen Datenbank werden nicht exportiert: ${missing.join(', ')}`)
        }
        const result = kreisFragmentWriter.writeKreisFragments(process.env.KATASTER_PATH, kreis, admin, metadataFragments.buildKreisFiles(kreis, legacy, perGemeinde))
        written.add(kreis)
        kreise++
        files += result.files
    }
    // A Kreis that is no longer written must not leave an old directory and manifest behind
    for( const kreis of gemeindeType.KREISE ) {
        if( !written.has(kreis.getId()) ) {
            kreisFragmentWriter.removeKreisFragments(process.env.KATASTER_PATH, kreis.getId())
        }
    }
    consola.success(`Fragmente für ${kreise} Kreis(e) geschrieben, ${files} Dateien in ${metadataFragments.METADATA_FRAGMENT_FOLDER}`)
}

function checkEigentuemerComplete(eigentuemer:mutterrolle.Mutterrolle[]):void {
    for( const gemeinde of gemeindeType.GEMEINDEN ) {
        if( gemeinde.isPartsDone() && !eigentuemer.find(e => e.gemeinde.getId() == gemeinde.getId())) {
            consola.warn("Eigentuemer in Gemeinde "+gemeinde.getId()+" erwartet, aber keine Daten vorhanden. Überspringe.");
        }
    }
}

export async function generateNet() {
    await mapWriter.cleanupPointsOfType(PointType.NET);
    await mapWriter.cleanupPointsOfType(PointType.NET_MERIDIAN);
    await mapWriter.cleanupFlure();

    consola.start("Lese Vermessungspunkte");

    const net = await netReader.readNetPoints();
    const netPoints = calculateNet(net);

    consola.start("Berechne...");
    if(!calculatePoints(netPoints, false)) {
        consola.error("Konnte Punkte nicht vollständig berechnen")
    }

    await doWritePoints(netPoints, null, true);
    consola.success(netPoints.size, "Punkte geschrieben")
    
    consola.start("Berechne Fluren...");

    const calculatedFluren:mapWriter.CalculatedFlur[] = calculateFluren(net, netPoints);
    await mapWriter.writeFluren(calculatedFluren);
    consola.success(calculatedFluren.length, "Fluren geschrieben");
}

export async function generateMap(gemeinde:gemeindeType.GemeindeId, writeAllPoints:boolean):Promise<void> {
    const clashes = findPrefixClashes(gemeindeType.GEMEINDEN.map(g => g.getId()));
    if( clashes.length > 0 ) {
        const c = clashes[0];
        throw new Error(`Die Gemeinden ${c.ids.join(' und ')} haben dasselbe Feature-ID-Präfix ${c.prefix}; Generierung abgebrochen`);
    }

    if( gemeinde == null ) {
        await mapWriter.cleanUp();
    }
    else {
        await mapWriter.ensureAreaFidSchema();
        await mapWriter.cleanUpGemeinde(gemeinde);
    }
    
    consola.start("Lese vorverarbeitete Parzellen");

    const registry = await parzellenReader.readParzellen(gemeinde);
    consola.success(`${registry.all().length} vorverarbeitete Parzellen gelesen`)
    const net = await netReader.readNetPoints();
    const netPoints = calculateNet(net);
    const points = new Map<string,PointDescriptor>([...netPoints,...registry.allPoints()]);

    consola.start("Berechne Punkte...");

    if(!calculatePoints(points, false)) {
        consola.error("Konnte Punkte nicht vollständig berechnen")
    }

    consola.start(`Schreibe ${writeAllPoints ? 'alle ' : ''}Punkte...`);

    await doWritePoints(points, gemeinde, !writeAllPoints);

    consola.start("Berechne Parzellen...");
    const calculatedAreas:mapWriter.CalculatedArea[] = calculateAreas(registry, points);
    consola.start("Schreibe Parzellen...");
    await mapWriter.writeAreas(calculatedAreas);
    consola.success(calculatedAreas.length, "Parzellen geschrieben")
    await mapWriter.assignAreaFids(gemeinde);
    consola.success("Feature-IDs für Parzellen vergeben");

    consola.start("Berechne Gebäude");
    const calculatedBuildings:mapWriter.CalculatedBuilding[] = calculateBuildings(registry, points);
    await mapWriter.writeBuildings(calculatedBuildings);
    consola.success(calculatedBuildings.length, "Gebäude geschrieben")

    consola.start("Berechne Fluren");
    const calculatedFluren:mapWriter.CalculatedFlur[] = calculateFluren(net, points);
    await mapWriter.writeFluren(calculatedFluren);
    consola.success(calculatedFluren.length, "Fluren geschrieben")
    
    if( gemeinde != null ) {
        await generateUrkatasterInfo(gemeinde);
    }
    else {
        for( const g of gemeindeType.GEMEINDEN ) {
            if( g.isPartsPlanned() ) {
                await generateUrkatasterInfo(g)
            }
        }
    }

    const reader = await createRawDataReader()
    try {
        consola.start("Schreibe Lageangaben")
        const bezeichnungen = await reader.readBezeichnungen(gemeinde)
        await mapWriter.writeBezeichnungen(bezeichnungen)
        consola.success(bezeichnungen.length, "Lageangaben geschrieben")

        consola.start("Schreibe Straßen")
        const strassen = await reader.readStrassen(gemeinde)
        await mapWriter.writeStrassen(strassen)
        consola.success(strassen.length, "Straßen geschrieben")
    }
    finally {
        reader.close()
    }

    if( gemeinde == null ) {
        await generateMetadata();
    }

    await tileTables.rebuildTileTables(gemeinde);
}

function solveLocalCoordinateSystems(points:Map<string,PointDescriptor>):void {
    let changed:boolean;

    do {
        changed = false

        for( const p of points.values() ) {
            changed = changed || pointCalculator.solveLocalCoordinateSystems(p);
        }
    } while(changed)
}


function calculatePoints(points:Map<string,PointDescriptor>, strict:boolean):boolean {
    let changed:boolean;
    let needsCalculation:boolean;

    do {
        needsCalculation = false;
        changed = false;

        for( const p of points.values() ) {
            if( !p.isAbsolute() ) {
                const newP = pointCalculator.calculatePoint(p, points, strict);
                if( newP != null ) {
                    changed = true;
                    points.set(newP.id, newP);
                    needsCalculation = needsCalculation || !newP.isAbsolute()
                }
                else {
                    needsCalculation = true;
                }
            }
        }
    } while(needsCalculation && changed)

    return !needsCalculation;
}
