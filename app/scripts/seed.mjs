// Seeds ONLY the rows the app needs to start from a clean database:
// the Tari config, the approved demo event with its ticket type, and
// the 15 verified Web3 reference listings. Values are copied exactly
// from the original Muse deployment's database (read 2026-11-24).
// Accounts: 0, tickets: 0 — no fake members, tickets or transactions
// are ever seeded. Re-running is safe: rows that already exist are
// skipped. Run after `npm run migrate`.
import { eq } from "drizzle-orm";
import { getDb } from "../server/db.ts";
import * as schema from "../server/schema.ts";

const db = getDb();

// Tari config, id 1 (network esmeralda, template unpublished on chain
// yet; component address blank until the template is published).
const tariConfig = {
  id: 1,
  network: "esmeralda",
  templateAddress:
    "template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee",
  componentAddress: "",
  tariPaymentAddress:
    "129izhTa1tpEdV96GHuLpyD4zCLDW8muaRNrg6WejJPqTqSH8zgAoZQda5wToWwr5eKoWaPLyKMVQAKZwv7BhMxeGX5",
  codeUrl: "https://github.com/HeIsRav3n/doorlist",
  appUrl: "",
  description:
    "Doorlist: private, mobile-first event tickets on Tari Ootle. Ticket NFTs, walletless claim, QR door check-in, capped resale, organiser settle split.",
  announcementUrl: "",
  announcementPlatform: "none",
  licence: "MIT",
};

// Approved demo event, id 1, Sunday 2026-11-29 2pm PST (22:00 UTC).
const demoEvent = {
  id: 1,
  title: "Doorlist Live Demo - First Door",
  description:
    "Live demo of Doorlist end to end: buy a ticket, check in at the door with QR, and receive a proof of attendance collectible. Online demo run by Doorlist.",
  cover: "summit",
  category: "web3",
  startsAt: new Date("2026-11-29T22:00:00.000Z"),
  timezone: "America/Los_Angeles",
  venueName: "Online - Doorlist Live Demo",
  address: "Online",
  locality: "Online",
  lat: null,
  lng: null,
  entrance: "Online door check in",
  zone: "Online",
  capacity: 10,
  organiserName: "Doorlist",
  venuePartner: "Doorlist",
  organiserBps: 8000,
  venueBps: 2000,
  refundCutoffHours: 24,
  status: "live",
};

const demoTicketType = {
  id: 1,
  eventId: 1,
  name: "General",
  priceTari: 10,
  fiatLabel: "10 TARI",
  quantity: 10,
};

// The 15 verified Web3 reference listings, copied verbatim from the
// source database. Dates are midday UTC so the day never shifts with
// the viewer's timezone; the three online entries carry the deadline
// wording in dateNote. createdAt is the original import instant.
const REFERENCE_CREATED_AT = 1795436852431;
const referenceEvents = [
  { id: 1, name: "BlockCon Punta Cana", kind: "event", startsAt: 1795608000000, endsAt: 1795867200000, dateNote: "", city: "Punta Cana", country: "Dominican Republic", venue: "", online: 0, url: "https://www.blockcon.co/" },
  { id: 2, name: "Bitcoin Japan", kind: "event", startsAt: 1795780800000, endsAt: 1795867200000, dateNote: "", city: "Tokyo", country: "Japan", venue: "", online: 0, url: "https://btc-jpn.com" },
  { id: 3, name: "AusCryptoCon", kind: "event", startsAt: 1795867200000, endsAt: 1795953600000, dateNote: "", city: "Sydney", country: "Australia", venue: "", online: 0, url: "https://auscryptocon.com/" },
  { id: 4, name: "Binance Blockchain Week", kind: "event", startsAt: 1795867200000, endsAt: 1795953600000, dateNote: "", city: "Bangkok", country: "Thailand", venue: "", online: 0, url: "https://www.binanceblockchainweek.com" },
  { id: 5, name: "Blockchain Life", kind: "event", startsAt: 1796126400000, endsAt: 1796212800000, dateNote: "", city: "Dubai", country: "UAE", venue: "", online: 0, url: "https://blockchain-life.com/" },
  { id: 6, name: "Africa Bitcoin Conference", kind: "event", startsAt: 1796212800000, endsAt: 1796472000000, dateNote: "", city: "Blantyre", country: "Malawi", venue: "", online: 0, url: "https://afrobitcoin.org/" },
  { id: 7, name: "Abu Dhabi Finance Week", kind: "event", startsAt: 1796644800000, endsAt: 1796904000000, dateNote: "", city: "Abu Dhabi", country: "UAE", venue: "", online: 0, url: "https://www.adfw.com/" },
  { id: 8, name: "Global Blockchain Show", kind: "event", startsAt: 1796904000000, endsAt: 1796990400000, dateNote: "", city: "Abu Dhabi", country: "UAE", venue: "", online: 0, url: "https://www.globalblockchainshow.com/abu-dhabi/" },
  { id: 9, name: "BlockDown Dubai", kind: "event", startsAt: 1800964800000, endsAt: 1801051200000, dateNote: "", city: "Dubai", country: "UAE", venue: "", online: 0, url: "https://blockdownfestival.com" },
  { id: 10, name: "Plan B Forum El Salvador", kind: "event", startsAt: 1801224000000, endsAt: 1801310400000, dateNote: "", city: "San Salvador", country: "El Salvador", venue: "", online: 0, url: "https://planb.sv/" },
  { id: 11, name: "Web Summit Qatar", kind: "event", startsAt: 1801396800000, endsAt: 1801656000000, dateNote: "", city: "Doha", country: "Qatar", venue: "", online: 0, url: "https://qatar.websummit.com/tickets/attendees/" },
  { id: 12, name: "Consensus Hong Kong", kind: "event", startsAt: 1801483200000, endsAt: 1801656000000, dateNote: "", city: "Hong Kong", country: "Hong Kong", venue: "", online: 0, url: "https://consensus-hongkong.coindesk.com/register/" },
  { id: 13, name: "Tari November Build Contest", kind: "hackathon", startsAt: 1796126400000, endsAt: null, dateNote: "Submissions close 1 Dec 2026", city: "", country: "", venue: "", online: 1, url: "https://community.tari.com/t/november-build-contest-thread-mvp/520" },
  { id: 14, name: "Solana Perps Hackathon", kind: "hackathon", startsAt: 1796472000000, endsAt: null, dateNote: "Submissions close 5 Dec 2026", city: "", country: "", venue: "", online: 1, url: "https://hackathons.solana.com/hackathons/perps-and-prediction-markets" },
  { id: 15, name: "MetaEarth HARBOR Hackathon", kind: "hackathon", startsAt: 1795780800000, endsAt: null, dateNote: "Register by 27 Nov 2026", city: "", country: "", venue: "", online: 1, url: "https://www.mec.me/en-US/hackathon/harbor" },
];

async function seed() {
  const existingConfig = await db
    .select()
    .from(schema.tariConfig)
    .where(eq(schema.tariConfig.id, 1));
  if (existingConfig.length === 0) {
    await db.insert(schema.tariConfig).values(tariConfig);
    console.log("seeded tari_config id 1");
  } else {
    console.log("skip tari_config id 1 (already present)");
  }

  const existingEvent = await db
    .select()
    .from(schema.events)
    .where(eq(schema.events.id, 1));
  if (existingEvent.length === 0) {
    await db.insert(schema.events).values(demoEvent);
    console.log("seeded demo event id 1");
  } else {
    console.log("skip demo event id 1 (already present)");
  }

  const existingType = await db
    .select()
    .from(schema.ticketTypes)
    .where(eq(schema.ticketTypes.id, 1));
  if (existingType.length === 0) {
    await db.insert(schema.ticketTypes).values(demoTicketType);
    console.log("seeded demo ticket type id 1");
  } else {
    console.log("skip demo ticket type id 1 (already present)");
  }

  let refSeeded = 0;
  for (const e of referenceEvents) {
    const existing = await db
      .select()
      .from(schema.referenceEvents)
      .where(eq(schema.referenceEvents.id, e.id));
    if (existing.length === 0) {
      await db.insert(schema.referenceEvents).values({
        ...e,
        startsAt: new Date(e.startsAt),
        endsAt: e.endsAt === null ? null : new Date(e.endsAt),
        createdAt: new Date(REFERENCE_CREATED_AT),
      });
      refSeeded += 1;
    }
  }
  console.log(`seeded ${refSeeded} new reference events (${referenceEvents.length} total in seed)`);

  const counts = {
    tari_config: (await db.select().from(schema.tariConfig)).length,
    events: (await db.select().from(schema.events)).length,
    ticket_types: (await db.select().from(schema.ticketTypes)).length,
    reference_events: (await db.select().from(schema.referenceEvents)).length,
    accounts: (await db.select().from(schema.accounts)).length,
    tickets: (await db.select().from(schema.tickets)).length,
  };
  console.log("row counts after seed:", counts);
}

await seed();
