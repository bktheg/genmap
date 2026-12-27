//import 'module-alias/register.js'
import '#src/quietForPolicy'
import * as dotenv from 'dotenv'
import { consola, LogLevels } from "consola";
import { CustomFancyReporter } from '#src/customReporter';
setup();

import * as yargs from 'yargs'
import * as mapGenerator from '#kataster/mapGenerator'
import * as mapValidator from '#kataster/mapValidator'
import * as autoLayerGenerator from '#kataster/autoLayerGenerator'
import * as urkatasterInfoGenerator from '#kataster/urkatasterInfoGenerator'
import * as gemeindeType from '#kataster/gemeindeType'
import * as preview from '#services/preview/preview'
import * as tileTables from '#kataster/tileTables'
import * as tileExporter from '#kataster/tileExporter'
import * as contribution from '#services/publish/contribution/contribution'
import * as tileCache from '#services/preview/tileCache'
import * as accessProbe from '#services/publish/store/accessProbe'
import * as publishConfig from '#services/publish/store/publishConfig'
import * as publishPolicy from '#services/publish/store/publishPolicy'
import * as s3Client from '#services/publish/store/s3Client'
import * as clashRun from '#services/publish/merge/clashRun'
import * as dryRun from '#services/publish/merge/dryRun'
import * as manifestDiff from '#services/publish/merge/manifestDiff'
import * as publishRun from '#services/publish/merge/publishRun'
import * as metadataRun from '#services/publish/merge/metadataRun'
import * as fragmentRun from '#services/publish/merge/fragmentRun'
import * as legacyPlan from '#services/publish/merge/legacyPlan'
import * as legacyRun from '#services/publish/merge/legacyRun'
import * as fragmentPlan from '#services/publish/merge/fragmentPlan'
import * as metadataAssemble from '#services/publish/merge/metadataAssemble'
import * as fragmentSource from '#services/publish/merge/fragmentSource'
import * as assembleRun from '#services/publish/merge/assembleRun'
import * as tilejsonRun from '#services/publish/merge/tilejsonRun'
import * as tilejsonPlan from '#services/publish/merge/tilejsonPlan'
import * as siteCheck from '#services/publish/merge/siteCheck'
import * as verifyRun from '#services/publish/merge/verifyRun'
import * as verifyPlan from '#services/publish/merge/verifyPlan'
import * as restoreRun from '#services/publish/merge/restoreRun'
import * as restorePlan from '#services/publish/merge/restorePlan'
import * as invalidation from '#services/publish/store/invalidation'
import * as tileLayers from '#kataster/tileLayers'
import * as tileExportHelpers from '#kataster/tileExportHelpers'
import { hideBin } from 'yargs/helpers'
import * as database from '#utils/database'
import * as path from 'path'
import * as fs from 'fs'

const parsedArgs = yargs.default(hideBin(process.argv))
.command('prepare [gemeinde]', 'Bereitet die Rohdaten aus QGIS für die Kartengenerierung vor für eine bestimmte Gemeinde oder alle Gemeinden', (yargs) => {
    return yargs
        .positional('gemeinde', {
            describe: 'Gemeinde ID',
            default: ''
        })
    }, async (argv) => {
        setLogLevel(argv.verbose)
        consola.start('Vorverarbeitung für Gemeinde', argv.gemeinde || '*')
        await autoLayerGenerator.generateAutoLayer(argv.gemeinde ? gemeindeType.forId(argv.gemeinde) : null)
        consola.success('fertig')
    }
)
.command('generate [gemeinde]', 'Generiert die Karte aus den vorverarbeiteten Rohdaten für eine bestimmte Gemeinde oder alle Gemeinden', (yargs) => {
    return yargs
        .positional('gemeinde', {
            describe: 'Gemeinde ID',
            default: ''
        })
        .option('writeAllPoints', {
            type: 'boolean',
            description: 'Sollen wirklich alle Punkte geschrieben werden statt nur der Punkte des Netzes?',
            default: false
        })
    }, async (argv) => {
        setLogLevel(argv.verbose)
        consola.start('Erzeuge Karte für Gemeinde', argv.gemeinde || '*')
        await mapGenerator.generateMap(argv.gemeinde ? gemeindeType.forId(argv.gemeinde) : null, argv.writeAllPoints)
        tileCache.invalidate()
        consola.success('fertig')
    }
)
.command('map [gemeinde]', 'Bereitet die Rohdaten vor und generiert die Karte für eine bestimmte Gemeinde oder alle Gemeinden', (yargs) => {
    return yargs
        .positional('gemeinde', {
            describe: 'Gemeinde ID',
            default: ''
        })
        .option('writeAllPoints', {
            type: 'boolean',
            description: 'Sollen wirklich alle Punkte geschrieben werden statt nur der Punkte des Netzes?',
            default: false
        })
    }, async (argv) => {
        setLogLevel(argv.verbose)
        consola.start('Vorverarbeitung für Gemeinde', argv.gemeinde || '*')
        await autoLayerGenerator.generateAutoLayer(argv.gemeinde ? gemeindeType.forId(argv.gemeinde) : null)
        consola.start('Erzeuge Karte für Gemeinde', argv.gemeinde || '*')
        await mapGenerator.generateMap(argv.gemeinde ? gemeindeType.forId(argv.gemeinde) : null, argv.writeAllPoints)
        tileCache.invalidate()
        consola.success('fertig')
    }
)
.command('generate-net', 'Generiert das Vermessungsnetz aus den abgeschriebenen Vermessungsdateien', () => {}, async (argv) => {
    setLogLevel(argv.verbose)
    consola.start('Berechne Vermessungsnetz')
    await mapGenerator.generateNet()
    consola.success('fertig')
})
.command('generate-info', 'Generiert die Zusatzinfos zur Karte neu (Eigentümer usw)', () => {}, async (argv) => {
    setLogLevel(argv.verbose)
    consola.start('Berechne Zusatzinfos')
    await urkatasterInfoGenerator.generateUrkatasterInfo(null)
    await tileTables.rebuildTileTables(null)
    tileCache.invalidate()
    consola.success('fertig')
})
.command('metadata', 'Erzeugt die Metadaten zur Karte im neuen Format (Fragmente pro Kreis und index.json in out_metadata_kreise)', (yargs) => {
    return yargs.option('legacy', {
        type: 'boolean',
        description: 'Schreibt zusätzlich das alte Format nach out_metadata (Grundlage für "publish --metadata")'
    })
}, async (argv) => {
    setLogLevel(argv.verbose)
    consola.start('Erzeuge Metadaten')
    await mapGenerator.generateMetadata({ legacy: !!argv.legacy })
    await tileTables.rebuildTileTables(null)
    tileCache.invalidate()
    consola.success('fertig')
})
.command('metadata-assemble', 'Setzt die globalen Metadaten aus den Fragmenten der Kreise zusammen und schreibt sie in einen lokalen Ordner, liest nur und lädt nichts hoch', (yargs) => {
    return yargs
        .option('source', {
            type: 'string',
            choices: ['local', 'public'],
            default: 'local',
            description: 'Woher die Fragmente kommen: local = KATASTER_PATH/out_metadata_kreise, public = der öffentliche Speicher (nur lesen)'
        })
        .option('format', {
            type: 'string',
            choices: ['legacy', 'v2', 'both'],
            default: 'both',
            description: 'legacy = die vier globalen Dateien, v2 = metadata/index.json, both = alle'
        })
        .option('out', {
            type: 'string',
            description: 'Zielordner (Standard: KATASTER_PATH/out_metadata_assembled)'
        })
}, async (argv) => {
    setLogLevel(argv.verbose)
    try {
        for( const option of ['source', 'format', 'out'] ) {
            if( Array.isArray(argv[option]) ) {
                throw new Error(`Die Option --${option} darf nur einmal angegeben werden.`)
            }
        }
        const format = argv.format as metadataAssemble.AssembleFormat
        const outDir = assembleRun.resolveOutDir(argv.out as string, process.env.KATASTER_PATH)
        consola.start(`Setze die globalen Metadaten zusammen (Quelle: ${argv.source === 'public' ? 'öffentlicher Speicher' : 'lokal'}, Format: ${format})`)
        let result:assembleRun.AssembleResult
        if( argv.source === 'public' ) {
            warnAboutOverriddenVariables()
            const store = s3Client.getStore()
            try {
                result = await assembleRun.assembleToFolder(fragmentSource.publicSource(store), format, outDir)
            }
            finally {
                s3Client.destroyStore()
            }
        }
        else {
            const dir = assembleRun.localFragmentDir(process.env.KATASTER_PATH)
            result = await assembleRun.assembleToFolder(fragmentSource.localSource(dir), format, outDir)
            consola.warn(`Es wurden nur die lokal vorhandenen Kreise verwendet (${result.kreise.join(', ')}). Fehlen Kreise anderer Mitwirkender, ist das Ergebnis unvollständig; alle veröffentlichten Kreise gibt es mit --source public.`)
        }
        result.removed.forEach(key => consola.info(`Alte Datei entfernt: ${key}`))
        consola.success(`${result.written.length} Datei(en) aus ${result.kreise.length} Kreis(en) nach ${outDir} geschrieben.`)
        if( result.skipped.length > 0 ) {
            consola.error(`Das Ergebnis ist unvollständig: ${result.skipped.length} Kreis(e) bzw. Ordner wurden übersprungen (${result.skipped.join(', ')}), weil keine manifest.json vorliegt oder der Name kein gültiger Kreis ist. Bitte die Fragmente dieser Kreise vollständig veröffentlichen und den Befehl wiederholen.`)
            process.exitCode = 1
        }
    }
    catch( e ) {
        consola.error(e instanceof Error ? e.message : String(e))
        consola.debug(e)
        process.exitCode = 1
    }
})
.command('validate', 'Erzeugt die Metadaten zur Karte (Jsons, Gemeindedefinitionen, Grenzen)', () => {}, async (argv) => {
    setLogLevel(argv.verbose)
    consola.start('Validiere')
    await mapValidator.validateMap()
    consola.success('fertig')
})
.command('preview', 'Startet einen Server mit einer Preview der aktuellen Daten. Benötigt eine separat laufende UI', () => {}, async (argv) => {
    setLogLevel(argv.verbose)
    consola.start('Preview')
    await preview.start()
})
.command('export-tiles', 'Schreibt das komplette Kachelset lokal in einen Ordner (Standard: KATASTER_PATH/out_tiles/kataster1826)', (yargs) => {
    return yargs.option('out', {
        type: 'string',
        description: 'Zielordner'
    })
}, async (argv) => {
    setLogLevel(argv.verbose)
    consola.start('Exportiere Kacheln')
    if( !process.env.KATASTER_PATH ) {
        throw new Error('KATASTER_PATH ist nicht gesetzt')
    }
    const outDir = argv.out ?? path.join(process.env.KATASTER_PATH, 'out_tiles', 'kataster1826')
    const result = await tileExporter.exportTiles(outDir)
    if( result.failures.length > 0 ) {
        process.exitCode = 1
    }
})
.command('publish-check', 'Prüft die Zugangsdaten und Berechtigungen für das Veröffentlichen, ohne etwas zu verändern', (yargs) => {
    return yargs.option('kreis', {
        type: 'string',
        description: 'Kreis-Id(s), kommagetrennt, deren Schreibrecht geprüft werden soll'
    })
}, async (argv) => {
    setLogLevel(argv.verbose)
    consola.start('Prüfe Zugang zum Veröffentlichen')
    warnAboutOverriddenVariables()
    let store:s3Client.Store|undefined
    try {
        store = s3Client.getStore()
        const kreise = argv.kreis !== undefined ? publishConfig.validateKreisIds(argv.kreis as string | string[]) : []
        consola.info('Zugangsschlüssel: ' + publishConfig.maskKeyId(store.config.accessKeyId))
        consola.info('Region: ' + store.config.region)
        const owned = publishConfig.parseOwnedKreise(process.env)
        consola.info(owned.configured ? 'Eigene Kreise (OWNED_KREISE): ' + owned.kreise.join(', ') : 'Eigene Kreise (OWNED_KREISE): nicht gesetzt, die Eigentümerschaft wird nicht geprüft')
        publishConfig.ownershipLines(kreise, owned).forEach(line => consola.warn(line))

        const report = await accessProbe.checkAccess(store, kreise)
        let failed = 0
        for( const check of report.checks ) {
            if( check.ok ) {
                consola.success(check.name)
            }
            else {
                failed++
                consola.error(check.name + ': ' + check.message)
            }
        }
        if( kreise.length === 0 ) {
            consola.info('Schreiben der Kreis-Übersicht: nicht geprüft (kein Kreis angegeben)')
        }
        if( failed > 0 ) {
            consola.error(failed + (failed === 1 ? ' Prüfung ist' : ' Prüfungen sind') + ' fehlgeschlagen' + (report.stoppedEarly ? ' (weitere Prüfungen wurden abgebrochen)' : ''))
            process.exitCode = 1
        }
        else {
            consola.success('Alles in Ordnung: Veröffentlichen ist möglich.')
        }
    }
    catch( e ) {
        consola.error(e.message)
        consola.debug(e)
        process.exitCode = 1
    }
    finally {
        if( store ) {
            s3Client.destroyStore()
        }
    }
})
.command('publish-policy <kreise>', 'Gibt die IAM-Richtlinie für genau diese Kreise aus (kein AWS-Aufruf, keine Geheimnisse)', (yargs) => {
    return yargs.positional('kreise', {
        type: 'string',
        describe: 'Kreis-Id(s), kommagetrennt'
    })
}, async (argv) => {
    setLogLevel(argv.verbose)
    try {
        const input = {
            validateIds: publishConfig.validateKreisIds,
            kreise: publishConfig.validateKreisIds(argv.kreise as string),
            bucket: process.env.AWS_PUBLIC_BUCKET,
            distributionId: process.env.AWS_CLOUDFRONT_DISTRIBUTION_ID
        }
        process.stdout.write(publishPolicy.policyText(input))
        // Hints go to stderr (consola.warn), so the JSON on stdout can be redirected into a file
        consola.warn('Folgende Platzhalter in der Richtlinie noch ersetzen: ' + publishPolicy.usedPlaceholders(input).join(', '))
    }
    catch( e ) {
        consola.error(e.message)
        consola.debug(e)
        process.exitCode = 1
    }
})
.command('publish-prepare <kreise>', 'Erzeugt die Kacheln eines oder mehrerer Kreise lokal (Standard: KATASTER_PATH/out_kreise/<kreis>)', (yargs) => {
    return yargs.positional('kreise', {
        type: 'string',
        describe: 'Kreis-Id(s), kommagetrennt'
    })
    .option('yes', {
        type: 'boolean',
        description: 'Beantwortet die Rückfrage zur Eigentümerschaft (OWNED_KREISE) mit Ja'
    })
}, async (argv) => {
    setLogLevel(argv.verbose)
    const kreise = publishConfig.validateKreisIds(argv.kreise as string)
    try {
        if( !await checkOwnership(kreise, !!argv.yes, true, 'erzeugt', false) ) {
            return
        }
    }
    catch( e ) {
        consola.error(e.message)
        consola.debug(e)
        process.exitCode = 1
        return
    }
    consola.start('Erzeuge Beitrag')
    const result = await contribution.prepareContributions(kreise)
    if( result.failures.length > 0 ) {
        process.exitCode = 1
    }
})
.command('publish [kreise]', 'Veröffentlicht den lokalen Beitrag eines oder mehrerer Kreise (Kacheln, Metadaten-Fragmente und Index; die Dateien im alten Format, die die Webseite liest, nur mit --metadata-format=legacy|both) oder ohne Kreise mit --metadata die Dateien aus out_metadata (mit --dry-run nur Vergleich, nichts wird geschrieben)', (yargs) => {
    return yargs
        .positional('kreise', {
            type: 'string',
            describe: 'Kreis-Id(s), kommagetrennt'
        })
        .option('metadata', {
            type: 'boolean',
            description: 'Nur ohne Kreise: veröffentlicht die Dateien aus KATASTER_PATH/out_metadata (erzeugt von "genmap metadata --legacy"), nur geänderte werden hochgeladen'
        })
        .option('metadata-format', {
            type: 'string',
            description: 'Was aus den Metadaten-Fragmenten erzeugt wird: legacy (altes Format, liest die Webseite), v2 (nur metadata/index.json, Standard) oder both'
        })
        .option('dry-run', {
            type: 'boolean',
            description: 'Zeigt nur die Unterschiede zum veröffentlichten Stand, schreibt nichts'
        })
        .option('yes', {
            type: 'boolean',
            description: 'Schreibt nach der Planausgabe ohne Rückfrage'
        })
}, async (argv) => {
    setLogLevel(argv.verbose)
    try {
        if( !argv.kreise && !argv.metadata ) {
            throw new Error('Bitte Kreis-Id(s) angeben oder --metadata verwenden, zum Beispiel: genmap publish dortmund')
        }
        if( argv.kreise && argv.metadata ) {
            throw new Error('--metadata kann nicht zusammen mit Kreisen verwendet werden: die Dateien im alten Format schreibt "genmap publish <kreise>" selbst. Es wurde nichts veröffentlicht.')
        }
        const formatOption = argv.metadataFormat as unknown
        if( formatOption !== undefined && !argv.kreise ) {
            throw new Error('--metadata-format ist nur zusammen mit Kreisen möglich. Es wurde nichts veröffentlicht.')
        }
        if( formatOption !== undefined && ['legacy', 'v2', 'both'].indexOf(formatOption as string) < 0 ) {
            throw new Error('--metadata-format darf nur einmal angegeben werden und muss legacy, v2 oder both sein. Es wurde nichts veröffentlicht.')
        }
        const format = (formatOption || 'v2') as 'legacy'|'v2'|'both'
        const kreise = argv.kreise ? publishConfig.validateKreisIds(argv.kreise as string) : []
        const dry = !!argv.dryRun
        const baseDir = dryRun.defaultBaseDir()
        if( argv.metadata && !process.env.KATASTER_PATH ) {
            throw new Error('Die Umgebungsvariable KATASTER_PATH ist nicht gesetzt, der Ordner out_metadata kann nicht gefunden werden.')
        }
        if( !await checkOwnership(kreise, !!argv.yes, !dry, 'veröffentlicht', true) ) {
            return
        }
        if( !dry && !argv.yes && !process.stdin.isTTY ) {
            throw new Error('Keine interaktive Eingabe möglich. Mit --yes wird ohne Rückfrage geschrieben. Es wurde nichts veröffentlicht.')
        }
        const metadataDir = argv.metadata ? path.join(process.env.KATASTER_PATH, 'out_metadata') : null
        warnAboutOverriddenVariables()
        const store = s3Client.getStore()
        try {
            const confirmWith = (question:string) => async () => confirmWrite(question, !!argv.yes)
            const renderTilejson = (bounds:number[]) => tileExportHelpers.tilejsonText(tileLayers.buildTilejson(store.config.serverUrl, tileExportHelpers.roundBounds(bounds)))
            const writtenMetadata:string[] = []
            let tilejsonChanged = false
            let siteTilejson:string|null = null
            let siteTile:string|null = null
            let runError:Error|null = null
            let metadataResult:metadataRun.MetadataResult|null = null
            const writtenFragments:string[] = []
            let plannedFragments:string[] = []
            let publishedIndex:string|null = null
            let publishedAdmin:string|null = null
            const onAdminWritten = (text:string) => { publishedAdmin = text }
            const confirmLoss = legacyRun.lossQuestion(() => !!process.stdin.isTTY, question => askYesNo(question), line => consola.warn(line))
            let backup:legacyRun.RootBackup|undefined
            try {
                if( !dry && process.env.KATASTER_PATH ) {
                    backup = legacyRun.createBackup(legacyRun.defaultBackupRoot())
                }
                if( kreise.length > 0 ) {
                    consola.start(dry ? 'Vergleiche Beitrag mit dem veröffentlichten Stand (nichts wird geschrieben)' : 'Vergleiche Beitrag mit dem veröffentlichten Stand')
                    const results = await dryRun.dryRun(store, kreise, baseDir)
                    await clashRun.checkClashes(store, results.map(r => r.local))
                    // read only; damaged or clashing own fragments abort here, before anything is written
                    const gemeinden:{ [kreis:string]:string[] } = {}
                    results.forEach(r => { gemeinden[r.kreis] = r.local.gemeinden.map(g => g.id) })
                    const fragments = await fragmentRun.prepare(store, { kreise, dir: assembleRun.localFragmentDir(process.env.KATASTER_PATH), gemeinden, format })
                    const total = { new: 0, changed: 0, unchanged: 0, removed: 0 }
                    for( const result of results ) {
                        const lines = manifestDiff.formatDiff(result.kreis, result.diff, !!argv.verbose)
                        lines.forEach(line => consola.log(line))
                        if( result.diff.fidPrefixChanged.length > 0 ) {
                            consola.warn('Die fidPrefix-Werte folgender Gemeinden unterscheiden sich vom veröffentlichten Stand: ' + result.diff.fidPrefixChanged.join(', '))
                        }
                        const s = manifestDiff.summarize(result.diff)
                        total.new += s.new
                        total.changed += s.changed
                        total.unchanged += s.unchanged
                        total.removed += s.removed
                    }
                    if( results.length > 1 ) {
                        consola.info('Insgesamt: neu: ' + total.new + ', geändert: ' + total.changed + ', unverändert: ' + total.unchanged + ', entfernt: ' + total.removed)
                    }
                    if( dry ) {
                        const plan = await tilejsonRun.publishTilejson(store, { dryRun: true, local: results.map(r => r.local), renderTilejson, worldBounds: tileExporter.WORLD_BOUNDS })
                        consola.log(tilejsonPlan.formatTilejsonPlan(plan.state))
                        tilejsonChanged = plan.state !== 'unchanged'
                        if( fragments ) {
                            fragmentRun.planLines(fragments, !!argv.verbose).forEach(line => consola.log(line))
                            if( fragments.problem ) {
                                consola.warn(fragments.problem)
                            }
                            plannedFragments = fragmentRun.changedPaths(fragments)
                        }
                        consola.success('Trockenlauf beendet, es wurde nichts geschrieben.')
                    }
                    else {
                        const cacheSeconds = publishConfig.readTileCacheSeconds(process.env)
                        const confirm = confirmWith('Diesen Plan jetzt in die öffentlichen Kacheln schreiben?')
                        const run = await publishRun.publishRun(store, results, { baseDir, backupRoot: publishRun.defaultBackupRoot(), cacheSeconds, confirm })
                        consola.success('Veröffentlicht: ' + run.created + ' Kacheln neu, ' + run.replaced + ' ersetzt, ' + run.deleted + ' gelöscht, ' + run.unchanged + ' unverändert; Manifest geschrieben für: ' + (run.manifests.length > 0 ? run.manifests.join(', ') : 'keinen Kreis (unverändert)'))
                        if( run.backupDir ) {
                            consola.info('Sicherung der ersetzten Kacheln: ' + run.backupDir + ' (bleibt bestehen, bis Sie den Ordner löschen)')
                        }
                        const tilejson = await tilejsonRun.publishTilejson(store, { dryRun: false, local: [], renderTilejson, worldBounds: tileExporter.WORLD_BOUNDS, onWritten: () => { tilejsonChanged = true } })
                        consola.success(tilejsonPlan.formatTilejsonPlan(tilejson.state) + (tilejson.written ? ' (veröffentlicht)' : ''))
                        tilejsonChanged = tilejson.written
                        siteTilejson = tilejson.text
                        const published:{ [tile:string]:boolean } = {}
                        results.forEach(r => Object.keys(r.local.tiles).forEach(t => { published[t] = true }))
                        siteTile = tilejsonPlan.pickCheckTile(run.writtenTiles.filter(t => published[t]), results.reduce((all:string[], r) => all.concat(Object.keys(r.local.tiles)), []))
                        if( fragments ) {
                            fragmentRun.planLines(fragments, !!argv.verbose).forEach(line => consola.log(line))
                            if( fragments.problem ) {
                                consola.warn(fragments.problem)
                            }
                            const liveWarning = 'Achtung: dabei werden Dateien überschrieben, die die Live-Webseite liest. '
                            const indexText = format === 'legacy' ? '' : ' und den Index'
                            let confirmed = true
                            const asked = fragmentRun.hasChanges(fragments)
                            if( asked ) {
                                if( !argv.yes ) {
                                    consola.info('Ohne --yes wird für die Metadaten gesondert nachgefragt.')
                                }
                                const question = fragmentRun.changesLive(fragments)
                                    ? liveWarning + 'Diese Metadaten-Fragmente, die Dateien im alten Format' + indexText + ' jetzt veröffentlichen?'
                                    : 'Diese Metadaten-Fragmente' + indexText + ' jetzt veröffentlichen?'
                                confirmed = await confirmWrite(question, !!argv.yes)
                            }
                            if( confirmed ) {
                                // everything is computed again now; what was not part of the question must not be written unasked
                                const approved = asked ? fragmentRun.plannedAssembled(fragments) : []
                                const confirmAssembled = async (keys:string[]) => confirmWrite(keys.some(legacyPlan.isGlobalFile)
                                    ? liveWarning + 'Die neu berechneten globalen Dateien jetzt veröffentlichen?'
                                    : 'Den Metadaten-Index jetzt veröffentlichen?', !!argv.yes)
                                const published = await fragmentRun.publish(store, fragments, { writtenPaths: writtenFragments, backup, approved, confirmAssembled, confirmLoss, onAdminWritten })
                                publishedIndex = published.indexText
                                const line = fragmentPlan.publishedLine(published.written, published.problems.length > 0)
                                if( line !== null ) {
                                    consola.success(line)
                                }
                                published.problems.forEach(problem => {
                                    consola.error(problem)
                                    process.exitCode = 1
                                })
                            }
                            else {
                                consola.info('Abgebrochen. Es wurden keine Metadaten veröffentlicht.')
                                process.exitCode = 1
                            }
                        }
                    }
                }
                if( metadataDir ) {
                    consola.start(dry ? 'Vergleiche Metadaten mit dem veröffentlichten Stand (nichts wird geschrieben)' : 'Vergleiche Metadaten mit dem veröffentlichten Stand')
                    const question = 'Achtung: dabei werden Dateien überschrieben, die die Live-Webseite liest. Diese Metadaten-Dateien jetzt veröffentlichen?'
                    metadataResult = await metadataRun.publishMetadata(store, { dir: metadataDir, dryRun: dry, verbose: !!argv.verbose, writtenPaths: writtenMetadata, backup, confirm: confirmWith(question), confirmLoss, onAdminWritten })
                    if( metadataResult.problem ) {
                        consola.error(metadataResult.problem)
                        process.exitCode = 1
                    }
                }
            }
            catch( e ) {
                runError = e
            }

            const metadataPaths = dry
                ? plannedFragments.concat(metadataResult ? metadataResult.changedPaths : [])
                : writtenFragments.concat(writtenMetadata)
            const paths = tilejsonPlan.invalidationPaths({ tilejsonChanged, metadataPaths })
            let invalidationError:Error|null = null
            if( dry ) {
                if( !runError ) {
                    tilejsonPlan.formatInvalidationPlan(paths, true).forEach(line => consola.log(line))
                }
            }
            else if( paths.length > 0 ) {
                try {
                    await invalidation.invalidatePaths(store, paths)
                }
                catch( e ) {
                    invalidationError = new Error('Die Daten sind veröffentlicht, aber die Auffrischung der Auslieferung ist fehlgeschlagen: ' + e.message + ' Nicht aufgefrischte Pfade: ' + paths.join(', ') + '. Die Webseite zeigt sie erst nach Ablauf der Zwischenspeicherung.')
                }
            }
            if( runError ) {
                consola.error(runError.message)
                consola.debug(runError)
                process.exitCode = 1
            }
            if( invalidationError ) {
                consola.error(invalidationError.message)
                process.exitCode = 1
            }
            if( backup && backup.dir() ) {
                consola.info('Sicherung der überschriebenen Dateien im alten Format: ' + backup.dir() + ' (bleibt bestehen, bis Sie den Ordner löschen)')
            }
            if( !dry && ((!runError && siteTilejson !== null) || publishedAdmin !== null) && store.config.s3Endpoint ) {
                consola.info('S3_ENDPOINT ist gesetzt: die Webseite wird nicht geprüft (sie liest nicht aus dem Test-Speicher).')
            }
            else if( !dry ) {
                const report = (result:siteCheck.SiteCheckResult, what:string) => {
                    result.lines.forEach(line => {
                        if( !result.ok ) { consola.error(line) }
                        else if( result.stale && invalidationError ) { consola.warn(what + ' zeigt noch den alten Inhalt, weil die Auffrischung der Auslieferung fehlgeschlagen ist (siehe oben).') }
                        else if( result.stale ) { consola.warn(line) }
                        else { consola.success(line) }
                    })
                    if( !result.ok ) {
                        process.exitCode = 1
                    }
                }
                if( !runError && siteTilejson !== null ) {
                    report(await siteCheck.checkSite({ serverUrl: store.config.serverUrl, expectedTilejsonText: siteTilejson, layers: tileLayers.LAYERS.map(l => l.name), tile: siteTile }), 'Die tilejson-Datei')
                    if( publishedIndex !== null ) {
                        report(await siteCheck.checkIndex({ serverUrl: store.config.serverUrl, expected: fragmentPlan.indexEntries(publishedIndex) }), 'Der Metadaten-Index')
                    }
                }
                if( publishedAdmin !== null ) {
                    report(await siteCheck.checkAdmin({ serverUrl: store.config.serverUrl, expected: publishedAdmin }), 'admin.json')
                }
            }
        }
        finally {
            s3Client.destroyStore()
        }
    }
    catch( e ) {
        consola.error(e.message)
        consola.debug(e)
        process.exitCode = 1
    }
})
.command('publish-verify', 'Prüft das gesamte öffentliche Kachelset auf Konsistenz, liest nur und schreibt nichts', (yargs) => yargs, async (argv) => {
    setLogLevel(argv.verbose)
    try {
        warnAboutOverriddenVariables()
        const store = s3Client.getStore()
        try {
            const result = await verifyRun.verifyPublic(store)
            result.warnings.forEach(w => consola.warn(w))
            result.notes.forEach(n => consola.info(n))
            const lines = verifyPlan.formatReport(result.problems, { tiles: result.tiles, kreise: result.kreise, ownersIncomplete: result.ownersIncomplete }, verifyRun.RULES)
            if( result.problems.length === 0 ) {
                lines.forEach(line => consola.success(line))
            }
            else {
                lines.forEach(line => consola.log(line))
                process.exitCode = 1
            }
        }
        finally {
            s3Client.destroyStore()
        }
    }
    catch( e ) {
        consola.error(e.message)
        consola.debug(e)
        process.exitCode = 1
    }
})
.command('publish-restore <run>', 'Schreibt die gesicherten Kacheln eines Veröffentlichungslaufs (KATASTER_PATH/out_backup/<run>) zurück', (yargs) => {
    return yargs
        .positional('run', {
            type: 'string',
            describe: 'Name des Sicherungsordners, z.B. 20261129-101500'
        })
        .option('dry-run', {
            type: 'boolean',
            description: 'Zeigt nur, was zurückgeschrieben würde, schreibt nichts'
        })
        .option('force', {
            type: 'boolean',
            description: 'Überschreibt auch Kacheln, die seit dem Lauf verändert wurden'
        })
        .option('yes', {
            type: 'boolean',
            description: 'Schreibt nach der Planausgabe ohne Rückfrage'
        })
}, async (argv) => {
    setLogLevel(argv.verbose)
    try {
        const run = String(argv.run)
        if( !restorePlan.validRunName(run) ) {
            throw new Error('Ungültiger Lauf "' + run + '". Erwartet wird der Name eines Ordners unter out_backup, zum Beispiel 20261129-101500.')
        }
        const dry = !!argv.dryRun
        if( !dry ) {
            assertCanConfirm(!!argv.yes, 'zurückgeschrieben')
        }
        const runDir = path.join(publishRun.defaultBackupRoot(), run)
        warnAboutOverriddenVariables()
        const store = s3Client.getStore()
        try {
            const cacheSeconds = publishConfig.readTileCacheSeconds(process.env)
            const result = await restoreRun.restoreRun(store, {
                runDir, force: !!argv.force, dryRun: dry, cacheSeconds,
                confirm: async (plan) => confirmWrite('Diese Kacheln jetzt zurückschreiben? (' + plan.restore + ' zurückschreiben, ' + plan.delete + ' löschen)', !!argv.yes, 'zurückgeschrieben')
            })
            if( result.problems ) {
                consola.error('Nicht alle Kacheln konnten zurückgeschrieben werden, siehe unten.')
                process.exitCode = 1
            }
            else if( result.executed ) {
                consola.success('Zurückschreiben beendet.')
            }
            // the last lines are the summary and the hint to publish again
            if( result.executed || (!dry && result.skipped.length > 0) ) {
                restorePlan.formatOutcome(result.info, result, cacheSeconds).forEach(line => consola.log(line))
            }
        }
        finally {
            s3Client.destroyStore()
        }
    }
    catch( e ) {
        consola.error(e.message)
        consola.debug(e)
        process.exitCode = 1
    }
})
.option('verbose', {
    alias: 'v',
    type: 'boolean',
    description: 'Aktiviert zusätzliche Logausgaben',
})
.parseAsync()

parsedArgs.then(() => database.close())


function setLogLevel(verbose:unknown):void {
    consola.level = verbose ? LogLevels.verbose : LogLevels.info
}

function warnAboutOverriddenVariables():void {
    const envFile = path.join(process.cwd(), '.env')
    if( !fs.existsSync(envFile) ) {
        return
    }
    let fileValues:{ [key:string]:string }
    try {
        fileValues = dotenv.parse(fs.readFileSync(envFile))
    }
    catch( e ) {
        consola.warn('Die .env-Datei konnte nicht gelesen werden: ' + (e as Error).message)
        return
    }
    for( const name of publishConfig.overriddenVariables(fileValues, process.env) ) {
        if( name === 'AWS_ACCESS_KEY_ID' ) {
            consola.warn('AWS_ACCESS_KEY_ID ist auch im Computer gesetzt (' + publishConfig.maskKeyId(process.env[name]) + ') und hat Vorrang vor der .env-Datei (' + publishConfig.maskKeyId(fileValues[name]) + '). Verwendet wird: ' + publishConfig.maskKeyId(process.env[name]))
        }
        else {
            consola.warn(name + ' ist auch im Computer gesetzt und hat Vorrang vor der .env-Datei')
        }
    }
}

function setup() {
    dotenv.config()
    consola.setReporters([new CustomFancyReporter()])
}

// Aborts before any write if there is no way to ask. doneWord completes "Es wurde nichts <doneWord>."
function assertCanConfirm(yes:boolean, doneWord:string):void {
    if( !yes && !process.stdin.isTTY ) {
        throw new Error('Keine interaktive Eingabe möglich. Mit --yes wird ohne Rückfrage geschrieben. Es wurde nichts ' + doneWord + '.')
    }
}

// Returns true if the command may continue. mayAsk=false (dry run): warns only.
// askIfUnset=false (publish-prepare, only local work): nothing is said or asked while OWNED_KREISE is not set.
async function checkOwnership(kreise:string[], yes:boolean, mayAsk:boolean, doneWord:string, askIfUnset:boolean):Promise<boolean> {
    const owned = publishConfig.parseOwnedKreise(process.env)
    if( !owned.configured && !askIfUnset ) {
        return true
    }
    const lines = publishConfig.ownershipLines(kreise, owned)
    if( lines.length === 0 ) {
        return true
    }
    lines.forEach(line => consola.warn(line))
    if( !mayAsk || yes ) {
        return true
    }
    assertCanConfirm(yes, doneWord)
    if( await askYesNo('Trotzdem fortfahren? (j/N)') ) {
        return true
    }
    consola.info('Es wurde nichts ' + doneWord + '.')
    process.exitCode = 1
    return false
}

// Only a strict true counts as yes (a cancelled prompt must never count as yes).
async function askYesNo(question:string):Promise<boolean> {
    return (await consola.prompt(question, { type: 'confirm', initial: false })) === true
}

async function confirmWrite(question:string, yes:boolean, doneWord:string = 'veröffentlicht'):Promise<boolean> {
    if( yes ) {
        return true
    }
    assertCanConfirm(yes, doneWord)
    return await askYesNo(question)
}
