/** A made-up library. Every title, person and address in here is fictional. */

export function rng(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 }
}

export const USERS = [
  { id: 1001, name: 'pixelpat', title: 'Pat', email: 'pat@example.com', home: 1, admin: true, love: [3, 5, 1], night: 0.25 },
  { id: 1002, name: 'juniper', title: 'Juniper', email: 'juniper@example.com', home: 1, love: [1, 7, 1], night: 0.1 },
  { id: 1003, name: 'grandma_rose', title: 'Grandma Rose', email: 'rose@example.com', home: 0, love: [2, 6, 0], night: 0 },
  { id: 1004, name: 'theo.k', title: 'Theo', email: 'theo@example.com', home: 0, love: [4, 4, 0], night: 0.5 },
  { id: 1005, name: 'moss', title: 'Moss', email: 'moss@example.com', home: 0, love: [2, 3, 6], night: 0.3 },
  { id: 1006, name: 'kit_and_bo', title: 'Kit & Bo', email: 'kitbo@example.com', home: 0, love: [1, 9, 0], night: 0.05 },
  { id: 1007, name: 'dr_sato', title: 'Dr. Sato', email: 'sato@example.com', home: 0, love: [6, 1, 1], night: 0.4 },
  { id: 1008, name: 'wendell', title: 'Wendell', email: '', home: 0, love: [1, 1, 0], night: 0.2 },
] as const

const MOVIES: [string, number, string, string][] = [
  ['The Lighthouse Clerk', 2019, 'Drama;Mystery', 'A records clerk is posted to an island lighthouse and finds that the last forty years of logbooks were all written on the same night.'],
  ['Copper Moon', 1987, 'Science Fiction;Adventure', 'Two scrap pilots race a mining company to a moon that rings like a bell.'],
  ['Paper Tigers of Alder Street', 2004, 'Comedy;Family', 'Four kids rebuild an abandoned arcade before the summer ends.'],
  ['Nine Quiet Miles', 2021, 'Thriller', 'A night bus breaks down in a tunnel. The driver counts one passenger too many.'],
  ['Saltwater Radio', 1998, 'Romance;Drama', 'A ship radio operator falls for a voice on a frequency that was retired years ago.'],
  ['The Last Good Umbrella', 2016, 'Comedy', 'It has rained for a year. One shop still has stock.'],
  ['Hollow Orbit', 2023, 'Science Fiction;Thriller', 'A station crew wakes to find the planet below has turned to face them.'],
  ['Marigold and the Machine', 2012, 'Animation;Family', 'A gardener teaches a dismantling robot how to plant things instead.'],
  ['Dust Parade', 1974, 'Western', 'A brass band crosses the desert to play one funeral.'],
  ['Second Shift', 2008, 'Crime;Drama', 'Two security guards notice that the museum is one painting richer every morning.'],
  ['A Field Guide to Falling', 2022, 'Drama', 'A retired stuntwoman trains the daughter she never told about her job.'],
  ['The Glass Orchard', 1965, 'Mystery', 'An heir returns home to find every tree replaced with a perfect copy.'],
  ['Midnight at the Aquarium', 2018, 'Horror', 'The tanks are full again. Nobody filled them.'],
  ['Kilowatt', 1992, 'Action', 'A lineman has one storm to restart a city that somebody wants dark.'],
  ['Every Other Thursday', 2014, 'Romance;Comedy', 'They share a flat, a cat and a calendar, but have never met.'],
  ['The Cartographer\'s Cat', 2020, 'Animation;Adventure', 'A cat keeps walking off the edge of the map, and coming back with sand on its paws.'],
  ['Low Tide', 1981, 'Crime', 'A fishing town pulls up a car with last week\'s newspaper in it, dated next year.'],
  ['Ten Thousand Kites', 2006, 'Drama;Family', 'A village answers a flood with string and paper.'],
  ['Static Bloom', 2024, 'Science Fiction', 'A botanist grows a flower that only opens near lies.'],
  ['The Understudy', 2010, 'Thriller;Drama', 'She knows every line. That is the problem.'],
  ['Brass Monkeys', 1968, 'Comedy;Crime', 'The heist would have worked if the monkeys had been on time.'],
  ['North of Nothing', 2025, 'Adventure', 'Three surveyors walk toward a mountain that keeps its distance.'],
  ['Velvet Static', 1995, 'Music;Drama', 'A lounge singer hears tomorrow\'s set list in the feedback.'],
  ['The Baker Street Irregular Verbs', 2017, 'Comedy;Mystery', 'A grammar teacher solves the only crime she has ever been accused of.'],
  ['Snowblind Hotel', 2002, 'Horror;Thriller', 'Check-out was at eleven. It has been eleven for days.'],
  ['Atlas Shrimp', 2015, 'Animation;Comedy', 'He is small. The ocean is heavy. Somebody has to.'],
  ['Room for One More Ghost', 2025, 'Comedy;Horror', 'The haunted house has a waiting list.'],
  ['The Long Way to Pemberton', 1959, 'Adventure;Romance', 'Two rivals, one motorcycle, no map.'],
  ['Undertow', 2011, 'Thriller', 'A swimming coach sees a champion lap time set by nobody.'],
  ['Clockwork Harvest', 2026, 'Science Fiction;Drama', 'The tractors have unionised.'],
  ['Moth Season', 2026, 'Horror', 'Leave one light on. Only one.'],
  ['The Ferryman\'s Discount', 2026, 'Comedy;Fantasy', 'Half price if you can make him laugh.'],
]
const SHOWS: [string, number, string, string, number[]][] = [
  ['Harbor Lights', 2015, 'Drama;Crime', 'A coast guard dispatcher solves cases without ever leaving her desk.', [10, 10, 8]],
  ['The Night Shift Bakery', 2020, 'Comedy', 'Bread is made while the city sleeps. So are most of its worst decisions.', [12, 12, 12, 6]],
  ['Orbital Janitors', 2018, 'Science Fiction;Comedy', 'Somebody has to clean up after the space age.', [8, 8, 8]],
  ['Fernwood County', 2009, 'Mystery', 'Population 412. Then 411.', [13, 13]],
  ['Small Kingdoms', 2022, 'Documentary', 'Entire empires, filmed in a single garden.', [6, 6]],
  ['Rook & Daughter', 2017, 'Crime;Drama', 'A chess hustler and his daughter play cities instead of boards.', [10, 10, 10]],
  ['Captain Biscuit', 2019, 'Animation;Family', 'The seven seas are mostly milk.', [20, 20]],
  ['The Quiet Floor', 2024, 'Thriller', 'The elevator has a button that no one installed.', [8, 8]],
  ['Two Left Feet', 2013, 'Romance;Comedy', 'A ballroom school for people who were told not to.', [10, 10]],
  ['Permafrost', 2025, 'Science Fiction;Thriller', 'What melts first is the alibi.', [10]],
]
const ARTISTS: [string, string, [string, number][]][] = [
  ['Glass Animals of Ohio', 'Indie', [['Porch Songs', 2019], ['Telephone Weather', 2023]]],
  ['The Slow Elevators', 'Jazz', [['Mezzanine Blues', 1996], ['Going Up', 2001]]],
  ['Neon Hymnal', 'Electronic', [['Choir Mode', 2021], ['Saint Voltage', 2026]]],
  ['Marrow & Pine', 'Folk', [['Kindling', 2017]]],
  ['DJ Lamplighter', 'Electronic', [['Gaslight District', 2024]]],
]
const EP1 = ['The', 'A', 'No', 'Every', 'Last', 'Second', 'Quiet', 'Broken', 'Borrowed', 'Seven']
const EP2 = ['Tide', 'Ledger', 'Witness', 'Window', 'Promise', 'Lantern', 'Tenant', 'Signal', 'Mile', 'Recipe', 'Visitor', 'Key', 'Storm', 'Photograph']

export interface Item {
  ratingKey: number; type: 'movie' | 'show' | 'season' | 'episode' | 'artist' | 'album' | 'track'; title: string; year?: number; genres: string[]; summary: string; section: number
  parent?: Item; children: Item[]; index?: number; duration: number; addedAt: number; res: string; hdr: boolean; bitrate: number; vcodec: string; acodec: string; channels: number; rating: number; content: string
}
export const SECTIONS = [{ key: 1, title: 'Movies', type: 'movie' }, { key: 2, title: 'TV Shows', type: 'show' }, { key: 3, title: 'Music', type: 'artist' }]

export function buildCatalog(now = Math.floor(Date.now() / 1000)) {
  const r = rng(42), items = new Map<number, Item>()
  let key = 100
  const make = (p: Partial<Item> & Pick<Item, 'type' | 'title' | 'section'>): Item => {
    const uhd = r() < 0.3
    const it: Item = {
      ratingKey: key++, genres: [], summary: '', children: [], duration: 0, addedAt: now - Math.floor(r() * 900) * 86400, rating: Math.round((5.5 + r() * 4) * 10) / 10, content: ['PG', 'PG-13', 'R', 'TV-14'][Math.floor(r() * 4)]!,
      res: uhd ? '4k' : r() < 0.8 ? '1080' : '720', hdr: uhd && r() < 0.8, bitrate: uhd ? 24000 + Math.floor(r() * 30000) : 5000 + Math.floor(r() * 9000), vcodec: uhd || r() < 0.4 ? 'hevc' : 'h264', acodec: ['aac', 'ac3', 'eac3', 'truehd'][Math.floor(r() * 4)]!, channels: r() < 0.6 ? 6 : 2, ...p,
    }
    items.set(it.ratingKey, it)
    return it
  }
  const movies = MOVIES.map(([title, year, g, summary], i) => make({ type: 'movie', title, year, genres: g.split(';'), summary, section: 1, duration: (82 + Math.floor(r() * 70)) * 60000, ...(i >= MOVIES.length - 5 && { addedAt: now - Math.floor((0.3 + r() * 5.5) * 86400) }) }))
  const shows = SHOWS.map(([title, year, g, summary, seasons], si) => {
    const show = make({ type: 'show', title, year, genres: g.split(';'), summary, section: 2 })
    const len = 22 + Math.floor(r() * 30)
    seasons.forEach((n, s) => {
      const season = make({ type: 'season', title: `Season ${s + 1}`, index: s + 1, parent: show, section: 2, genres: show.genres })
      show.children.push(season)
      for (let e = 1; e <= n; e++) {
        const fresh = [1, 2, 9].includes(si) && s === seasons.length - 1 && e > n - (si === 9 ? 3 : si === 1 ? 6 : 1)
        season.children.push(make({ type: 'episode', title: `${EP1[Math.floor(r() * EP1.length)]} ${EP2[Math.floor(r() * EP2.length)]}`, index: e, parent: season, section: 2, year: year + s, genres: show.genres, duration: (len + Math.floor(r() * 6)) * 60000, summary: `${show.title}, season ${s + 1}, episode ${e}. ${summary}`, ...(fresh && { addedAt: now - Math.floor((0.5 + (n - e) * 0.4) * 86400) }) }))
      }
    })
    return show
  })
  const artists = ARTISTS.map(([title, genre, albums], ai) => {
    const artist = make({ type: 'artist', title, genres: [genre], section: 3, summary: `${title} make ${genre.toLowerCase()} records at their own pace.` })
    albums.forEach(([name, year], i) => {
      const album = make({ type: 'album', title: name, year, parent: artist, genres: [genre], index: i + 1, section: 3, ...(ai === 2 && i === 1 && { addedAt: now - 2 * 86400 }) })
      artist.children.push(album)
      for (let t = 1; t <= 9; t++) album.children.push(make({ type: 'track', title: `${EP1[Math.floor(r() * EP1.length)]} ${EP2[Math.floor(r() * EP2.length)]}`, index: t, parent: album, section: 3, duration: (150 + Math.floor(r() * 200)) * 1000, acodec: 'flac', channels: 2, bitrate: 900 }))
    })
    return artist
  })
  return { items, movies, shows, artists }
}
export type Catalog = ReturnType<typeof buildCatalog>

export const PLAYERS = [
  { title: 'Living Room TV', platform: 'webOS', product: 'Plex for LG', machine: 'demo-lg-01', version: '6.5', local: 1 },
  { title: 'Bedroom Shield', platform: 'Android', product: 'Plex for Android (TV)', machine: 'demo-shield-02', version: '11', local: 1 },
  { title: 'Chrome', platform: 'Chrome', product: 'Plex Web', machine: 'demo-chrome-03', version: '131.0', local: 0 },
  { title: 'iPhone', platform: 'iOS', product: 'Plex for iOS', machine: 'demo-ios-04', version: '18.2', local: 0 },
  { title: 'Roku Express', platform: 'Roku', product: 'Plex for Roku', machine: 'demo-roku-05', version: '14.0', local: 0 },
  { title: 'Apple TV', platform: 'tvOS', product: 'Plex for Apple TV', machine: 'demo-atv-06', version: '18.2', local: 0 },
  { title: 'Plexamp', platform: 'Android', product: 'Plexamp', machine: 'demo-amp-07', version: '15', local: 0 },
]
/** TEST-NET addresses (RFC 5737) and private ones: none of these belong to anybody. */
export const ipFor = (user: number, local: boolean) => (local ? `192.168.1.${20 + (user % 100)}` : `203.0.113.${user % 250}`)
