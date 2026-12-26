
export const PLACEHOLDER_BUCKET = '<PUBLIC_BUCKET>'
export const PLACEHOLDER_DISTRIBUTION = '<DISTRIBUTION_ID>'
export const PLACEHOLDER_ACCOUNT = '<ACCOUNT_ID>'

export interface PolicyInput {
    // validateKreisIds of publishConfig (passed in so this file has no runtime imports)
    validateIds:(value:string[]) => string[]
    bucket?:string
    distributionId?:string
    kreise:string[]
}

function given(value:string|undefined):string|null {
    return value && value.trim() !== '' ? value.trim() : null
}

export function usedPlaceholders(input:PolicyInput):string[] {
    const result:string[] = []
    if( !given(input.bucket) ) result.push(PLACEHOLDER_BUCKET)
    if( !given(input.distributionId) ) result.push(PLACEHOLDER_DISTRIBUTION)
    result.push(PLACEHOLDER_ACCOUNT)
    return result
}

export function buildPolicy(input:PolicyInput):any {
    const kreise = input.validateIds(input.kreise)
    if( kreise.length === 0 ) {
        throw new Error('Mindestens eine Kreis-Id ist nötig, um eine Richtlinie zu erzeugen.')
    }
    const bucket = given(input.bucket) ?? PLACEHOLDER_BUCKET
    const distribution = given(input.distributionId) ?? PLACEHOLDER_DISTRIBUTION
    const arn = 'arn:aws:s3:::' + bucket
    const ownManifests = kreise.map(kreis => arn + '/manifests/' + kreis + '/*')
    return {
        Version: '2012-10-17',
        Statement: [
            {
                Sid: 'KachelsetLesenSchreibenLoeschen',
                Effect: 'Allow',
                Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
                Resource: arn + '/tilesets/kataster1826/*'
            },
            {
                Sid: 'EigeneKreisUebersicht',
                Effect: 'Allow',
                Action: ['s3:GetObject', 's3:PutObject'],
                Resource: ownManifests.length === 1 ? ownManifests[0] : ownManifests
            },
            {
                Sid: 'UebersichtenAllerKreiseLesen',
                Effect: 'Allow',
                Action: 's3:GetObject',
                Resource: arn + '/manifests/*'
            },
            {
                Sid: 'MetadatenSchreiben',
                Effect: 'Allow',
                Action: ['s3:GetObject', 's3:PutObject'],
                Resource: [
                    arn + '/admin.json',
                    arn + '/allparzellen.json',
                    arn + '/eigentuemer.json',
                    arn + '/bezeichnungen.json',
                    arn + '/parzellen_*',
                    arn + '/mutterrollen_*',
                    arn + '/haeuserbuch_*'
                ]
            },
            {
                Sid: 'MetadatenFragmenteLesen',
                Effect: 'Allow',
                Action: 's3:GetObject',
                Resource: arn + '/metadata/*'
            },
            {
                Sid: 'AuflistenNurInDenBenutztenOrdnern',
                Effect: 'Allow',
                Action: 's3:ListBucket',
                Resource: arn,
                Condition: { StringLike: { 's3:prefix': ['tilesets/kataster1826/*', 'manifests/*', 'metadata/*',
                    'admin.json', 'allparzellen.json', 'eigentuemer.json', 'bezeichnungen.json', 'parzellen_*', 'mutterrollen_*', 'haeuserbuch_*'] } }
            },
            {
                Sid: 'AuslieferungAuffrischen',
                Effect: 'Allow',
                Action: 'cloudfront:CreateInvalidation',
                Resource: 'arn:aws:cloudfront::' + PLACEHOLDER_ACCOUNT + ':distribution/' + distribution
            },
            {
                Sid: 'EigeneMetadatenFragmente',
                Effect: 'Allow',
                Action: ['s3:GetObject', 's3:PutObject'],
                Resource: kreise.map(kreis => arn + '/metadata/' + kreis + '/*').concat(arn + '/metadata/index.json')
            }
        ]
    }
}

export function policyText(input:PolicyInput):string {
    return JSON.stringify(buildPolicy(input), null, 2) + '\n'
}
