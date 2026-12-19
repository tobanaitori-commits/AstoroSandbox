/**
 * アプリに同梱した外部のデータ・画像・ライブラリ（計算に使う天体暦）の出典と使用許諾（右のパネルの「クレジット」タブ）。
 * 説明は src/i18n/{ja,en}.json の credits.items.<id>。files は public/data/ の下のファイル。
 */
import dsoAtlas from '../../public/data/dso-atlas.json';

export interface DataCredit {
  id: string;
  /** 表示する出典（著作者の表記。翻訳しない） */
  attribution: string;
  license: string;
  licenseUrl: string;
  url: string;
  files: readonly string[];
  /** 個々の画像の出典（あれば） */
  details?: readonly string[];
}

export const DATA_CREDITS: readonly DataCredit[] = [
  {
    id: 'hygStars',
    attribution: 'HYG Database v4.1 (David Nash / astronexus)',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    url: 'https://github.com/astronexus/HYG-Database',
    files: ['stars-hyg41.bin', 'LICENSE-HYG.txt'],
  },
  {
    id: 'tycho2',
    attribution: 'Tycho-2 Catalogue (Høg et al. 2000, A&A 355, L27; ESA / CDS VizieR I/259)',
    license: 'Free use with acknowledgement (ESA / CDS)',
    licenseUrl: 'https://cds.unistra.fr/vizier-org/licences_vizier.html',
    url: 'https://cdsarc.cds.unistra.fr/viz-bin/cat/I/259',
    files: ['stars-tycho2-deep.bin', 'LICENSE-TYCHO2.txt'],
  },
  {
    id: 'hygDso',
    attribution: 'HYG Database — deep-sky objects (David Nash / astronexus)',
    license: 'CC BY-SA 2.5',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.5/',
    url: 'https://github.com/astronexus/HYG-Database',
    files: ['dso-hyg.json'],
  },
  {
    id: 'openNgc',
    attribution: 'OpenNGC (Mattia Verga et al.)',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    url: 'https://github.com/mattiaverga/OpenNGC',
    files: [],
  },
  {
    id: 'esoMilkyWay',
    attribution: 'ESO/S. Brunier — The Milky Way panorama (eso0932a)',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    url: 'https://www.eso.org/public/images/eso0932a/',
    files: ['milkyway-eso0932a-starless.jpg', 'LICENSE-SKY-IMAGES.txt'],
  },
  {
    id: 'esoDso',
    attribution: 'ESO, ESA/Hubble, NOIRLab/NSF/AURA, Legacy Surveys / D. Lang (Perimeter Institute) — nebula, galaxy and star cluster images',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    url: 'https://www.eso.org/public/images/',
    files: ['dso-atlas.jpg', 'dso-atlas.json', 'LICENSE-SKY-IMAGES.txt'],
    details: dsoAtlas.patches.map((p) => `${p.name} (${p.eso}): ${p.credit}`),
  },
  {
    id: 'nasaBlueMarble',
    attribution: 'NASA Earth Observatory — Blue Marble Next Generation, July 2004 (R. Stöckli et al.)',
    license: 'Public Domain (NASA imagery, not copyrighted)',
    licenseUrl: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
    url: 'https://visibleearth.nasa.gov/images/74092/july-blue-marble-next-generation',
    files: ['earth-bmng-july.jpg', 'earth-water.png'],
  },
  {
    id: 'nasaBlackMarble',
    attribution: 'NASA Earth Observatory — Black Marble 2016 (Earth at Night), Suomi NPP VIIRS Day/Night Band (M. Román, NASA GSFC)',
    license: 'Public Domain (NASA imagery, not copyrighted)',
    licenseUrl: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
    url: 'https://earthobservatory.nasa.gov/features/NightLights',
    files: ['earth-blackmarble-2016.jpg'],
  },
  {
    id: 'usgsMoon',
    attribution: 'USGS Astrogeology Science Center — Moon Clementine UVVIS 750 nm Global Mosaic 118 m v2 (DoD/NASA Clementine) and LRO LOLA Global LDEM 118 m (NASA/GSFC LOLA team)',
    license: 'Public Domain (U.S. Government work)',
    licenseUrl: 'https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits',
    url: 'https://astrogeology.usgs.gov/search/map/moon_clementine_uvvis_750nm_global_mosaic_118m_v2',
    files: ['moon-clementine-750.jpg', 'moon-lola-height.png'],
  },
  {
    id: 'usgsMars',
    attribution: 'USGS Astrogeology Science Center — Mars Viking MDIM 2.1 color mosaic (NASA Viking Orbiter; color by NASA Ames), via the USGS planetary map server (WMS)',
    license: 'Public Domain (U.S. Government work)',
    licenseUrl: 'https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits',
    url: 'https://astrogeology.usgs.gov/search/map/mars_viking_global_color_mosaic_925m',
    files: ['mars-viking-mdim21-color.jpg'],
  },
  {
    id: 'nasaJupiterCassini',
    attribution: 'NASA/JPL/Space Science Institute — Cassini global map of Jupiter, PIA07782',
    license: 'Public Domain (NASA imagery, not copyrighted)',
    licenseUrl: 'https://www.jpl.nasa.gov/jpl-image-use-policy',
    url: 'https://photojournal.jpl.nasa.gov/catalog/PIA07782',
    files: ['jupiter-cassini-pia07782.jpg'],
  },
  {
    id: 'nasaSaturnCassini',
    attribution: 'NASA/JPL/Space Science Institute — Cassini image of Saturn, PIA06193 (latitude band colors sampled into src/data/saturnBands.ts)',
    license: 'Public Domain (NASA imagery, not copyrighted)',
    licenseUrl: 'https://www.jpl.nasa.gov/jpl-image-use-policy',
    url: 'https://photojournal.jpl.nasa.gov/catalog/PIA06193',
    files: [],
  },
  {
    id: 'astronomyEngine',
    attribution: 'Astronomy Engine (Don Cross)',
    license: 'MIT License',
    licenseUrl: 'https://github.com/cosinekitty/astronomy/blob/master/LICENSE',
    url: 'https://github.com/cosinekitty/astronomy',
    files: [],
  },
  {
    id: 'jplSsd',
    attribution: 'NASA/JPL Solar System Dynamics — Horizons ephemerides, Small-Body Database, Planetary Satellite Mean Elements and Physical Parameters',
    license: 'Public Domain (U.S. Government work)',
    licenseUrl: 'https://www.jpl.nasa.gov/jpl-image-use-policy',
    url: 'https://ssd.jpl.nasa.gov/',
    files: [],
  },
];
