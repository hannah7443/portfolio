// Data for the 3D About page (app/about), from Figma "about-3d" (1197:483) and the card frames that
// replace its center card (1210:589 duke … 1210:619 cafe). All coordinates are in the 1728 × 1117
// frame's px; z is depth in px, negative = farther away. See app/ABOUT_DEPTH_SPEC.md.

export type ClusterId = "duke" | "piano" | "figma" | "dj" | "art" | "cafe";
export type CardId = "intro" | ClusterId;

/**
 * Every photo (public/about). Most are web-sized copies of the originals in public/about-clear
 * (upright, sRGB, 2000px on the long side); the cards reuse their cluster's photo, so card_figma,
 * card_art and card_cafe point at the same files. hero and the video posters are Figma exports.
 */
export const IMG = {
  hero: "/about/hero.jpg",
  duke1: "/about/duke1.jpg",
  duke2: "/about/duke-bereal.jpg",
  piano: "/about/piano.jpg",
  figma1: "/about/figma1.jpg",
  figma2: "/about/figma2.jpg",
  figma3: "/about/figma3.jpg",
  figma4: "/about/figma4.jpg",
  wxduvid: "/about/wxduvid.jpg",
  wxdu2: "/about/wxdu2.jpg",
  wxdu: "/about/wxdu.jpg",
  art1: "/about/art1.jpg",
  art2: "/about/art2.jpg",
  cafe1: "/about/cafe1.jpg",
  cafe2: "/about/cafe2.jpg",
  card_piano: "/about/card_piano.jpg",
  card_figma: "/about/figma3.jpg",
  card_art: "/about/art2.jpg",
  card_dj: "/about/card_dj.jpg",
  card_cafe: "/about/cafe1.jpg",
} as const;
export type ImageKey = keyof typeof IMG;

/**
 * Photos that play a video instead (muted, looped), the photo as its poster: the radio cluster's
 * top photo and the dj card play the radio video, the piano photo and card play Chopin.
 */
export const VIDEOS: Partial<Record<ImageKey, string>> = {
  card_dj: "/about-hover/Radio-DJ-Video.mp4",
  wxduvid: "/about-hover/Radio-DJ-Video.mp4",
  piano: "/about-hover/Chopin-B.mp4",
  card_piano: "/about-hover/Chopin-B.mp4",
};

/**
 * The center card for each cluster: title, body, and the fixed width of its text pane. Body text
 * may hold links as [text](url).
 */
export const CARDS: Record<
  CardId,
  { title: string; tw: number; body: string[] }
> = {
  intro: {
    title: "Hi, I’m Hannah!",
    tw: 224,
    body: [
      "I’m a Duke student studying Computational Media, an interdepartmental major between CS and Visual Media.",
      "I approach design from an interdisciplinary lens, drawing inspiration from multimedia, sound, and computation.",
    ],
  },
  duke: {
    title: "@ Duke",
    tw: 222,
    body: [
      "I’m currently pursuing a Bachelor’s Degree in Computational Media, an interdepartmental major between the CS and Visual & Media Departments at Duke. I’m also pursuing a Music Minor.",
      "Outside of academics, I’m involved in the Duke Product Lab, Computing Team @ WXDU (Duke & Durham’s radio station), Figma @ Duke, and Duke Music.",
    ],
  },
  piano: {
    title: "Classical Piano",
    tw: 268,
    body: [
      "Classical piano is a form of self-expression and comfort for me. Learning new pieces of music reminds me that the creative process is a journey to enjoy in itself. I particularly find joy in performing for my friends, sharing my musical interpretations with others, and exploring new genres.",
      "Currently, my favorite genre of classical music is Impressionism - Ravel and Debussy influence me as a musician and artist.",
      "I truly find community in music, and will always hold it close to my heart.",
    ],
  },
  figma: {
    title: "Figma Campus Leader",
    tw: 342,
    body: [
      "As a Figma Campus Leader at Duke, I host events to grow the design community on campus! From hosting workshops featuring product design educators at Figma to turning a classroom into a matcha cafe for an evening, I love talking to others about all things design.",
    ],
  },
  art: {
    title: "Art - Hannah’s Mosaic",
    tw: 420,
    body: [
      "As an artist, I am deeply interested in exploring ‘gray areas’ of human experience, such as inexplicable emotions and experiences.",
      "Many of my experiments draw on intersections between computational art, creative coding, mixed media, sound, and nature. I like to consider this intersection my ‘mosaic of creativity’, and I post my experiments online [@hannahsmosaic](https://x.com/hannahsmosaic). You can also view them on the Playground section of this website!",
      "Ultimately, I want to draw attention to what truly makes us human in the age of AI through my art.",
    ],
  },
  dj: {
    title: "WXDU College Radio DJ",
    tw: 470,
    body: [
      "In addition to leading design for WXDU, Duke & Durham’s radio station, I am a Radio DJ! I host a show every Wednesday, from 8-9 PM, where I play songs from rock and shoegaze to jazz and electronic experimental music. [Tune in here!](https://www.wxdu.org/)",
      "WXDU is a truly unique corner within Duke and beyond. Highlighting indie artists and local music, it’s a sound hub that I look forward to entering each week for my show. I also enjoy connecting to the Durham community through talking to other community members and highlighting local events through saying PSAs during my show.",
    ],
  },
  cafe: {
    title: "Cafe Enthusiast",
    tw: 300,
    body: [
      "My go-to spot for locking in is at a cafe. I’m always on the quest to find the perfect cafe spot. And if you ask if I have room for a sweet treat, the answer is always yes (my current favorite in NYC: thai tea bingsoo from Chong).",
      "View my rankings on beli [here](https://beliapp.co/profile/hannahhshin). I take it very seriously!!",
    ],
  },
};

/**
 * Each card's carousel: every photo of its cluster as [image, width/height]. The card is always
 * CARD_H tall; its photo pane is CARD_H × aspect wide and the text pane keeps the card's width, so
 * the card resizes per photo (Figma's two duke cards: 451 + 222 = 673, 268 + 226 = 494).
 */
export const CARD_H = 339;
export const CAROUSEL: Record<CardId, [ImageKey, number][]> = {
  intro: [["hero", 449 / 337]],
  duke: [
    ["duke1", 4 / 3],
    ["duke2", 1500 / 2000],
  ],
  piano: [["card_piano", 449 / 339]],
  figma: [
    ["figma2", 1078 / 1323],
    ["figma1", 1],
    ["card_figma", 4 / 3],
    // Carousel only; not in the cluster.
    ["figma4", 3 / 4],
  ],
  dj: [
    ["card_dj", 180 / 339],
    ["wxdu2", 3 / 4],
    ["wxdu", 4 / 3],
  ],
  art: [
    ["card_art", 3 / 4],
    ["art1", 3 / 4],
  ],
  cafe: [
    ["card_cafe", 3 / 4],
    ["cafe2", 3 / 4],
  ],
};

/** A cluster photo that the carousel shows as a sharper card crop. */
export const PHOTO_ALIAS: Partial<Record<ImageKey, ImageKey>> = {
  piano: "card_piano",
  figma3: "card_figma",
  wxduvid: "card_dj",
  art2: "card_art",
  cafe1: "card_cafe",
};

export type Cluster = {
  id: ClusterId;
  z: number;
  box: [number, number, number, number];
  /** Photos bottom to top (Figma layer order): [image, x, y, w, h]. */
  items: [ImageKey, number, number, number, number][];
  lab: {
    x: number;
    y: number;
    w: number;
    h: number;
    tag: string;
    body: string[];
  };
};

export const CLUSTERS: Cluster[] = [
  {
    id: "duke",
    z: -280,
    box: [82, 87, 480, 377],
    items: [
      ["duke1", 208, 87, 271, 204],
      ["duke2", 82, 158, 173, 219],
    ],
    lab: {
      x: 237,
      y: 250,
      w: 172,
      h: 86,
      tag: "DUKE UNIVERSITY",
      body: ["CS + Visual Media Major [Computational Media]", "Music Minor"],
    },
  },
  {
    id: "piano",
    z: -460,
    box: [692, 58, 1107, 301],
    items: [["piano", 692, 58, 314, 207]],
    lab: {
      x: 892,
      y: 188,
      w: 215,
      h: 113,
      tag: "CLASSICAL PIANIST",
      body: [
        "Trained @ Manhattan School of Music Precollege for 6 years. Currently pursuing a music minor at Duke.",
      ],
    },
  },
  {
    id: "figma",
    z: 90,
    box: [1305, 210, 1692, 575],
    items: [
      ["figma1", 1305, 210, 209, 209],
      ["figma3", 1501, 221, 191, 143],
      ["figma2", 1511, 364, 172, 211],
    ],
    lab: {
      x: 1337,
      y: 400,
      w: 189,
      h: 107,
      tag: "FIGMA CAMPUS LEADER",
      body: [
        "As a Figma Campus Leader at Duke, I focus on growing Duke’s design community. We’ve hosted Matcha Cafe Figma workshops, portfolio workshops, and more!",
      ],
    },
  },
  {
    id: "dj",
    z: 230,
    box: [141, 620, 451, 995],
    items: [
      // The radio video, a little bigger than Figma's 124 × 221 (grown up and left, keeping its aspect).
      ["wxduvid", 160, 620, 155, 276],
      ["wxdu2", 141, 820, 131, 175],
      ["wxdu", 272, 848, 179, 134],
    ],
    lab: {
      x: 287,
      y: 780,
      // Bigger than Figma's 153 × 68, so the text sits in the pane with room to spare.
      w: 190,
      h: 88,
      tag: "WXDU COLLEGE RADIO DJ!",
      body: [
        "Tune in [every Wednesday from 8-9 PM](https://www.wxdu.org/) to hear my jazz-rock fusion show!",
      ],
    },
  },
  {
    id: "art",
    z: -170,
    box: [677, 748, 1093, 1085],
    items: [
      ["art1", 849, 760, 244, 325],
      ["art2", 677, 788, 187, 249],
    ],
    lab: {
      x: 771,
      y: 748,
      w: 223,
      h: 122,
      tag: "ARTIST",
      body: [
        "At the intersection of creative coding, mixed media, and sound, I create art that explores human connection & experiences.",
      ],
    },
  },
  {
    id: "cafe",
    z: -560,
    box: [1378, 723, 1675, 1057],
    items: [
      ["cafe2", 1378, 836, 166, 221],
      ["cafe1", 1507, 723, 168, 224],
    ],
    lab: {
      x: 1462,
      y: 925,
      w: 162,
      h: 97,
      tag: "CAFE ENTHUSIAST",
      body: [
        "My best lock-in sessions happen at my favorite cafes. I’m always on the quest to find the perfect cafe spot - view my rankings on [my beli](https://beliapp.co/profile/hannahhshin) here!",
      ],
    },
  },
];

export const HERO_BOX: [number, number, number, number] = [527, 361, 1200, 700];

export type SquareSrc = {
  id: string;
  grp: string;
  /** The cluster the group belongs to; "~id" marks a bridge plane between the card and that cluster. */
  own: string;
  w: number;
  h: number;
  /** Figma absoluteTransform relative to the frame: [t00, t01, tx, t10, t11, ty]. */
  m: [number, number, number, number, number, number];
  fill: boolean;
  sw: number;
  /** Only on the three lids, which become real hinged faces. */
  t3?: number[];
  snapped?: boolean;
};

/** Hannah's squares, from the Plugin API (gaps closed, connector faces dropped: spec §6a). */
export const SQUARES: SquareSrc[] = [
  {
    id: "1197:527",
    grp: "Group 74",
    own: "dj",
    w: 42.84,
    h: 45.14,
    m: [1, 0, 93, 0, 1, 810.2],
    fill: false,
    sw: 0.77,
  },
  {
    id: "1197:528",
    grp: "Group 74",
    own: "dj",
    w: 42.84,
    h: 45.14,
    m: [1, 0, 135.32, 0, 1, 810.2],
    fill: true,
    sw: 0.77,
  },
  {
    id: "1197:529",
    grp: "Group 74",
    own: "dj",
    w: 42.84,
    h: 45.14,
    m: [1, 0, 135.32, 0, 1, 766],
    fill: false,
    sw: 0.77,
  },
  {
    id: "1197:530",
    grp: "Group 74",
    own: "dj",
    w: 42.84,
    h: 45.14,
    m: [1, 0, 177.63, 0, 1, 766],
    fill: false,
    sw: 0.77,
  },
  {
    id: "1197:562",
    grp: "Group 75",
    own: "dj",
    w: 67.62,
    h: 71.24,
    m: [0, 1, 470.76, -1, 0, 874.21],
    fill: false,
    sw: 1.21,
  },
  {
    id: "1197:563",
    grp: "Group 75",
    own: "dj",
    w: 67.62,
    h: 71.24,
    m: [0, 1, 470.76, -1, 0, 807.41],
    fill: true,
    sw: 1.21,
  },
  {
    id: "1197:564",
    grp: "Group 75",
    own: "dj",
    w: 67.62,
    h: 71.24,
    m: [0, 1, 401, -1, 0, 807.41],
    fill: false,
    sw: 1.21,
  },
  {
    id: "1197:565",
    grp: "Group 75",
    own: "dj",
    w: 67.62,
    h: 71.24,
    m: [0, 1, 401, -1, 0, 740.62],
    fill: false,
    sw: 1.21,
  },
  {
    id: "1197:493",
    grp: "Group 78",
    own: "duke",
    w: 23.06,
    h: 24.29,
    m: [1, 0, 169, 0, 1, 76],
    fill: true,
    sw: 0.41,
  },
  {
    id: "1197:494",
    grp: "Group 78",
    own: "duke",
    w: 23.06,
    h: 24.29,
    m: [1, 0, 169, 0, 1, 99.88],
    fill: false,
    sw: 0.41,
  },
  {
    id: "1197:495",
    grp: "Group 78",
    own: "duke",
    w: 23.06,
    h: 24.29,
    m: [1, 0, 169, 0, 1, 124.17],
    fill: false,
    sw: 0.41,
  },
  {
    id: "1197:496",
    grp: "Group 78",
    own: "duke",
    w: 23.06,
    h: 24.29,
    m: [1, 0, 191.61, 0, 1, 100.15],
    fill: true,
    sw: 0.41,
  },
  {
    id: "1197:522",
    grp: "Group 76",
    own: "duke",
    w: 47.84,
    h: 50.41,
    m: [1, 0, 456.02, 0, 1, 151.93],
    fill: true,
    sw: 0.85,
  },
  {
    id: "1197:523",
    grp: "Group 76",
    own: "duke",
    w: 47.84,
    h: 50.41,
    m: [1, 0, 456.02, 0, 1, 202.34],
    fill: false,
    sw: 0.85,
  },
  {
    id: "1197:524",
    grp: "Group 76",
    own: "duke",
    w: 47.84,
    h: 50.41,
    m: [1, 0, 502.16, 0, 1, 101.52],
    fill: false,
    sw: 0.85,
  },
  {
    id: "1210:582",
    grp: "Group 79",
    own: "~duke",
    w: 32.14,
    h: 33.86,
    m: [0, -1, 199, 1, 0, 375],
    fill: true,
    sw: 0.57,
  },
  {
    id: "1210:583",
    grp: "Group 79",
    own: "~duke",
    w: 32.14,
    h: 33.86,
    m: [0, -1, 165.72, 1, 0, 375],
    fill: false,
    sw: 0.57,
  },
  {
    id: "1210:584",
    grp: "Group 79",
    own: "~duke",
    w: 32.14,
    h: 33.86,
    m: [0, -1, 131.86, 1, 0, 375],
    fill: false,
    sw: 0.57,
  },
  {
    id: "1210:585",
    grp: "Group 79",
    own: "~duke",
    w: 32.14,
    h: 33.86,
    m: [0, -1, 164.18, 1, 0, 398.62],
    fill: true,
    sw: 0.57,
  },
  {
    id: "1224:668",
    grp: "Group 80",
    own: "piano",
    w: 40.39,
    h: 42.55,
    m: [0, -1, 788.93, -1, 0, 312],
    fill: true,
    sw: 0.72,
  },
  {
    id: "1224:669",
    grp: "Group 80",
    own: "piano",
    w: 40.39,
    h: 42.55,
    m: [0, -1, 747.11, -1, 0, 312],
    fill: false,
    sw: 0.72,
  },
  {
    id: "1224:670",
    grp: "Group 80",
    own: "piano",
    w: 40.39,
    h: 42.55,
    m: [0, -1, 704.55, -1, 0, 312],
    fill: false,
    sw: 0.72,
  },
  {
    id: "1224:671",
    grp: "Group 80",
    own: "piano",
    w: 40.39,
    h: 42.55,
    m: [0, -1, 746.63, -1, 0, 272.39],
    fill: true,
    sw: 0.72,
  },
  {
    id: "1228:830",
    grp: "pillar-1",
    own: "~duke",
    w: 67.62,
    h: 71.24,
    m: [1, 0, 325, 0, 1, 360.23],
    fill: false,
    sw: 1.21,
  },
  {
    id: "1228:831",
    grp: "pillar-1",
    own: "~duke",
    w: 67.62,
    h: 71.24,
    m: [1, 0, 391.79, 0, 1, 360.23],
    fill: true,
    sw: 1.21,
  },
  {
    id: "1228:833",
    grp: "pillar-1",
    own: "~duke",
    w: 67.62,
    h: 71.24,
    m: [1, 0, 391.79, 0, 1, 290.47],
    fill: false,
    sw: 1.21,
  },
  {
    id: "1228:834",
    grp: "pillar-1",
    own: "~duke",
    w: 67.62,
    h: 71.24,
    m: [1, 0, 391.79, 0, 1, 431.47],
    fill: false,
    sw: 1.21,
    snapped: true,
  },
  {
    id: "1228:835",
    grp: "pillar-1",
    own: "~duke",
    w: 67.62,
    h: 71.24,
    m: [1, 0, 458.59, 0, 1, 290.47],
    fill: false,
    sw: 1.21,
  },
  {
    id: "1228:836",
    grp: "pillar-1",
    own: "~duke",
    w: 53.08,
    h: 79.48,
    m: [1, 0, 512.49, 0, 1, 276],
    fill: true,
    sw: 1.21,
    t3: [7.49, -26.33, 60.32, -0.92],
  },
  {
    id: "1197:548",
    grp: "Group 77",
    own: "figma",
    w: 45.26,
    h: 47.68,
    m: [0, 1, 1456.13, -1, 0, 606],
    fill: true,
    sw: 0.81,
  },
  {
    id: "1197:549",
    grp: "Group 77",
    own: "figma",
    w: 45.26,
    h: 47.68,
    m: [0, 1, 1503.81, -1, 0, 606],
    fill: false,
    sw: 0.81,
  },
  {
    id: "1197:550",
    grp: "Group 77",
    own: "figma",
    w: 45.26,
    h: 47.68,
    m: [0, 1, 1408.45, -1, 0, 562.36],
    fill: false,
    sw: 0.81,
  },
  {
    id: "1228:812",
    grp: "pillar-3",
    own: "~piano",
    w: 76.89,
    h: 81.01,
    m: [0, 1, 1228.77, -1, 0, 324.54],
    fill: false,
    sw: 1.37,
  },
  {
    id: "1228:813",
    grp: "pillar-3",
    own: "~piano",
    w: 76.89,
    h: 81.01,
    m: [0, 1, 1228.77, -1, 0, 248.59],
    fill: true,
    sw: 1.37,
  },
  {
    id: "1228:815",
    grp: "pillar-3",
    own: "~piano",
    w: 76.89,
    h: 81.01,
    m: [0, 1, 1149.46, -1, 0, 248.59],
    fill: false,
    sw: 1.37,
  },
  {
    id: "1228:816",
    grp: "pillar-3",
    own: "~piano",
    w: 76.89,
    h: 81.01,
    m: [0, 1, 1309.78, -1, 0, 248.59],
    fill: false,
    sw: 1.37,
    snapped: true,
  },
  {
    id: "1228:817",
    grp: "pillar-3",
    own: "~piano",
    w: 76.89,
    h: 81.01,
    m: [0, 1, 1149.46, -1, 0, 172.65],
    fill: false,
    sw: 1.37,
  },
  {
    id: "1228:818",
    grp: "pillar-3",
    own: "~piano",
    w: 60.36,
    h: 90.37,
    m: [0, 1, 1133, -1, 0, 111.36],
    fill: true,
    sw: 1.37,
    t3: [8.51, -26.33, 60.32, -0.92],
  },
  {
    id: "1228:821",
    grp: "pillar-2",
    own: "~cafe",
    w: 76.89,
    h: 81.01,
    m: [0, -1, 1319.47, 1, 0, 637],
    fill: false,
    sw: 1.37,
  },
  {
    id: "1228:822",
    grp: "pillar-2",
    own: "~cafe",
    w: 76.89,
    h: 81.01,
    m: [0, -1, 1319.47, 1, 0, 712.95],
    fill: true,
    sw: 1.37,
  },
  {
    id: "1228:824",
    grp: "pillar-2",
    own: "~cafe",
    w: 76.89,
    h: 81.01,
    m: [0, -1, 1398.79, 1, 0, 712.95],
    fill: false,
    sw: 1.37,
  },
  {
    id: "1228:825",
    grp: "pillar-2",
    own: "~cafe",
    w: 76.89,
    h: 81.01,
    m: [0, -1, 1238.46, 1, 0, 712.95],
    fill: false,
    sw: 1.37,
    snapped: true,
  },
  {
    id: "1228:826",
    grp: "pillar-2",
    own: "~cafe",
    w: 76.89,
    h: 81.01,
    m: [0, -1, 1398.79, 1, 0, 788.89],
    fill: false,
    sw: 1.37,
  },
  {
    id: "1228:827",
    grp: "pillar-2",
    own: "~cafe",
    w: 60.36,
    h: 90.37,
    m: [0, -1, 1415.24, 1, 0, 850.18],
    fill: true,
    sw: 1.37,
    t3: [8.51, -26.33, 60.32, -0.92],
  },
  {
    id: "1197:532",
    grp: "Group 75b",
    own: "art",
    w: 45.56,
    h: 48,
    m: [1, 0, 1039.22, 0, 1, 1050.78],
    fill: true,
    sw: 0.81,
  },
  {
    id: "1210:587",
    grp: "Group 75b",
    own: "art",
    w: 45.56,
    h: 48,
    m: [1, 0, 996.22, 0, 1, 1050.78],
    fill: false,
    sw: 0.81,
  },
  {
    id: "1197:533",
    grp: "Group 75b",
    own: "art",
    w: 45.56,
    h: 48,
    m: [1, 0, 1084.22, 0, 1, 1050.78],
    fill: false,
    sw: 0.81,
  },
  {
    id: "1197:534",
    grp: "Group 75b",
    own: "art",
    w: 45.56,
    h: 48,
    m: [1, 0, 1084.22, 0, 1, 1003.78],
    fill: true,
    sw: 0.81,
  },
  {
    id: "1197:535",
    grp: "Group 75b",
    own: "art",
    w: 45.56,
    h: 48,
    m: [1, 0, 1129.22, 0, 1, 1003.78],
    fill: false,
    sw: 0.81,
  },
];
