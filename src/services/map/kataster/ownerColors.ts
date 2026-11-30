const GOLDEN_ANGLE = 137.50776405003785;
const COLORS_PER_TIER = 12;
const LIGHTNESS = [0.5, 0.36, 0.64, 0.28, 0.72];
const SATURATION = [0.75, 0.55, 0.9];

function hslToHex(h:number, s:number, l:number):string {
    const a = s * Math.min(l, 1 - l);
    const channel = (n:number) => {
        const k = (n + h / 30) % 12;
        const v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
        return Math.round(v * 255).toString(16).padStart(2, '0');
    };
    return `#${channel(0)}${channel(8)}${channel(4)}`;
}

// The hue steps by the golden angle, so any prefix of the sequence is spread widely
// over the color wheel: a few dozen owners get clearly different hues. After each tier
// of hues, lightness and saturation change, so even more than a thousand owners
// receive different colors.
export function ownerColor(index:number):string {
    const tier = Math.floor(index / COLORS_PER_TIER);
    const hue = (index * GOLDEN_ANGLE) % 360;
    const lightness = LIGHTNESS[tier % LIGHTNESS.length];
    const saturation = SATURATION[Math.floor(tier / LIGHTNESS.length) % SATURATION.length];
    return hslToHex(hue, saturation, lightness);
}

// Frequent owners come first and so receive the most distinguishable colors;
// the name breaks ties, so the result only depends on the data.
export function assignOwnerColors(owners:{ name:string, count:number }[]):Map<string, string> {
    const sorted = owners.slice().sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0)));
    const result = new Map<string, string>();
    sorted.forEach((o, i) => result.set(o.name, ownerColor(i)));
    return result;
}
