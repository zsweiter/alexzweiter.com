export interface Quality {
    level: 'low' | 'high';
    dpr: number;
    octaves: number;
    liquidSegments: number;
    liquidRadial: number;
    planetDetail: number;
    asteroidCount: number;
    asteroidDetail: number;
    starCount: number;
}

export function detectQuality(): Quality {
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const cores = navigator.hardwareConcurrency || 4;
    const low = coarse || cores <= 4;

    if (low) {
        return {
            level: 'low',
            dpr: Math.min(window.devicePixelRatio, 1.5),
            octaves: 4,
            liquidSegments: 220,
            liquidRadial: 56,
            planetDetail: 24,
            asteroidCount: 120,
            asteroidDetail: 2,
            starCount: 1200
        };
    }

    return {
        level: 'high',
        dpr: Math.min(window.devicePixelRatio, 2),
        octaves: 6,
        liquidSegments: 400,
        liquidRadial: 96,
        planetDetail: 48,
        asteroidCount: 280,
        asteroidDetail: 3,
        starCount: 2600
    };
}
