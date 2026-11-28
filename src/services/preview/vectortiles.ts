import * as express from 'express';
import * as tileCache from '#services/preview/tileCache'
import * as tileRenderer from '#kataster/tileRenderer'
import { isValidTile } from '#kataster/tileLayers'

const router = express.Router()
router.get('/:zoom/:x/:y.:format', async function(req, res, next) {
    const z = parseInt(req.params.zoom)
    const x = parseInt(req.params.x)
    const y = parseInt(req.params.y)

    if(!isValidTile(z, x, y) || !['pbf', 'mvt'].includes(req.params.format)) {
        res.status(400).send(`invalid tile: ${req.params.zoom}/${req.params.x}/${req.params.y}.${req.params.format}`)
        return
    }

    let pbf = tileCache.get(z, x, y)
    if (pbf === null) {
        pbf = await tileRenderer.renderTile(z, x, y)
        tileCache.put(z, x, y, pbf)
    }

    res.writeHead(200, {
        'Access-Control-Allow-Origin': "*",
        "Content-type": "application/vnd.mapbox-vector-tile",
        'Content-Length': pbf.length
    });
    res.end(pbf)
});

export default router;
