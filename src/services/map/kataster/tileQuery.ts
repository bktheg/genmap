import type { TileLayer } from '#kataster/tileLayers';

export function kreisPredicate(layer:TileLayer, alias:string, param:number):string {
    if( layer.scope == 'admin' ) {
        return `${alias}.kreis = $${param}`;
    }
    return `${alias}.gemeinde IN (SELECT g2.id FROM kataster_metadata_gemeinden g2 JOIN kataster_metadata_buergermeistereien b ON b.id = g2.buergermeisterei WHERE b.kreis = $${param})`;
}

export function buildLayerSql(layer:TileLayer, withKreis:boolean, doneOnly:boolean, extent:number, buffer:number):{ text:string, extraParam:number } {
    let next = layer.simplify ? 5 : 4;
    let join = '';
    const where = ['t.geom && e.g'];
    if( doneOnly ) {
        where.push('t.done');
    }
    let extraParam = -1;

    if( layer.zoomRule != null ) {
        extraParam = next++;
        join = ' LEFT JOIN kataster_metadata_gemeinden mg ON mg.id = t.gemeinde';
        if( layer.zoomRule == 'areasMinZoom' ) {
            where.push(`$1::int >= COALESCE(mg.areasminzoom, $${extraParam}::int)`);
        }
        else {
            where.push(`$1::int <= COALESCE(mg.mergedmaxzoom, $${extraParam}::int)`);
        }
    }
    if( layer.thinFullZoom != null ) {
        extraParam = next++;
        where.push(`mod(abs(hashtextextended(coalesce(t.name,'')||'/'||coalesce(t.flur::text,'')||'/'||ST_AsText(t.geom), 0)), 1000) < $${extraParam}::int`);
    }
    if( withKreis ) {
        const kreisParam = next++;
        where.push(kreisPredicate(layer, 't', kreisParam));
    }

    const geom = layer.simplify ? 'CASE WHEN $4::float8 > 0 THEN ST_SimplifyPreserveTopology(t.geom, $4::float8) ELSE t.geom END' : 't.geom';
    const columns = (layer.idColumn != null ? [layer.idColumn] : []).concat(layer.columns).map(c => /^[a-z_]+$/.test(c) ? `t.${c}` : `t."${c}"`).join(', ');
    const idArg = layer.idColumn != null ? `, '${layer.idColumn}'` : '';

    const text = `SELECT ST_AsMVT(q, '${layer.name}', ${extent}, 'geom'${idArg}) AS m FROM (
        SELECT ${columns}, ST_AsMVTGeom(${geom}, e.b, ${extent}, ${buffer}, true) AS geom
        FROM ${layer.table} t
        CROSS JOIN (SELECT ST_TileEnvelope($1::int,$2::int,$3::int) AS g, ST_TileEnvelope($1::int,$2::int,$3::int)::box2d AS b) e${join}
        WHERE ${where.join(' AND ')}
        ORDER BY ${layer.orderBy}) q`;
    return { text, extraParam };
}
