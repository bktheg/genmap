import express from 'express';
import type { Express } from 'express';
import * as path from 'path';
import * as metadataFragments from '#kataster/metadataFragments';

// The v2 metadata as in the public bucket: metadata/index.json and metadata/<kreis>/<file>
export function mountMetadata(app:Express, katasterPath:string):void {
    app.use('/metadata', express.static(path.join(katasterPath, metadataFragments.METADATA_FRAGMENT_FOLDER)));
}
