import express from 'express';
import * as path from 'path';
import * as fs from 'fs';
import logger from 'morgan';
import { buildTilejson } from '#kataster/tileLayers';
import { tileDataBounds, WORLD_BOUNDS } from '#kataster/tileExporter';
import { createBoundsProvider } from '#services/preview/boundsProvider';
import vectortiles from '#services/preview/vectortiles';
import { mountMetadata } from '#services/preview/metadataRoutes';
import { consola } from 'consola';

const katasterPath = process.env.KATASTER_PATH
const port = process.env.PREVIEW_PORT || 9000
let boundsFallbackLogged = false
const BOUNDS_TIMEOUT_MS = 2000
const BOUNDS_RETRY_MS = 30000

export function start():void {
    var app = express();
    const getBounds = createBoundsProvider(() => tileDataBounds(), {
        fallback: WORLD_BOUNDS,
        timeoutMs: BOUNDS_TIMEOUT_MS,
        retryAfterMs: BOUNDS_RETRY_MS,
        onFailure: message => {
            if (!boundsFallbackLogged) {
                boundsFallbackLogged = true;
                consola.warn(`tilejson mit Weltausdehnung: ${message}`);
            }
        }
    });

    console.log(process.cwd())

    app.use(function(req, res, next) {
        res.header("Access-Control-Allow-Origin", "*");
        res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept");
        next();
    });

    app.use(logger('dev'));
    app.use(express.json());
    app.use(express.urlencoded({ extended: false }));
    mountMetadata(app, katasterPath);
    app.use(express.static(katasterPath+'/out_metadata'));
    app.use('/tilesets', (req, res, next) => {
        if (!req.path.endsWith('tilejson.json')) {
            return next();
        }
        const filePath = path.join(katasterPath, 'tilesets', req.path);
        fs.readFile(filePath, 'utf8', (err, data) => {
            if (err) {
                return next();
            }
            const serverUrl = `${req.protocol}://${req.get('host')}`;
            const result = data.replace(/\{\{SERVER_URL\}\}/g, serverUrl);
            res.setHeader('Content-Type', 'application/json');
            res.send(result);
        });
    });
    app.use('/tilesets', express.static(katasterPath+'/tilesets'));
    app.get('/tilejson.json', async (req, res) => {
        const bounds = await getBounds();
        res.json(buildTilejson(`${req.protocol}://${req.get('host')}`, bounds, 'tiles'));
    });
    app.use('/tiles', vectortiles);
    app.use('/adressdaten', express.static(katasterPath+'/out_adressdaten'));

    app.listen(port, () => {
        console.log(`Preview listening on port ${port}`)
    })
}