//import 'module-alias/register.js'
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
import * as tileCache from '#services/preview/tileCache'
import { hideBin } from 'yargs/helpers'
import * as database from '#utils/database'
import * as path from 'path'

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
.command('metadata', 'Erzeugt die Metadaten zur Karte (Jsons, Gemeindedefinitionen, Grenzen)', () => {}, async (argv) => {
    setLogLevel(argv.verbose)
    consola.start('Erzeuge Metadaten')
    await mapGenerator.generateMetadata()
    await tileTables.rebuildTileTables(null)
    tileCache.invalidate()
    consola.success('fertig')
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

function setup() {
    dotenv.config()
    consola.setReporters([new CustomFancyReporter()])
}