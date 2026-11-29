import { useEffect, useId, useRef, useState } from "react";
import QRCode from "qrcode";
import heroNight from "./assets/hero-night.webp";
import coverRooftop from "./assets/cover-rooftop.webp";
import coverGig from "./assets/cover-gig.webp";
import coverMarket from "./assets/cover-market.webp";
import coverSummit from "./assets/cover-summit.webp";
import coverDay from "./assets/cover-day.webp";
import coverMeetup from "./assets/cover-meetup.webp";
import soonImg from "./assets/soon-real.webp";
// The map library (MapLibre plus its own React copy, about 1.2 MB of
// the bundle) is only ever reached through a dynamic import inside
// VenueMap, so its code does not run at cold launch: it loads the
// first time a map actually mounts. Its CSS stays in the bundle; it
// is small and the map needs it the moment it mounts.
import "./assets/hatch-maps.css";
import { mountPlaceListMap } from "./map_helpers.mjs";

export type PlaceRef = {
  label: string;
  venue?: string;
  address?: string;
  locality?: string;
  region?: string;
  country?: string;
  lat?: number;
  lng?: number;
  source?: string;
};

export const COVERS = {
  night: heroNight,
  rooftop: coverRooftop,
  gig: coverGig,
  market: coverMarket,
  summit: coverSummit,
  day: coverDay,
  meetup: coverMeetup,
} as const;
export type CoverKey = keyof typeof COVERS;
export const HERO = heroNight;
export const SOON_IMG = soonImg;

/** Soon has one look: the exact portrait the owner supplied,
    transparent, waving and holding a gold ticket. The style is
    still read from the device preference in local storage
    (dl_soon_style) so an older saved pick of a removed style
    falls back to this one, never a data row, and it applies on
    every screen at once, the gate included. */
export type SoonStyle = "real";

export const SOON_STYLES: { key: SoonStyle; label: string; note: string }[] = [
  { key: "real", label: "Real portrait", note: "The true portrait, every scale and spot" },
];

export function readSoonStyle(): SoonStyle {
  return "real";
}

/** The member's Soon style, shared by the corner and every picker.
    Picking a style saves it on the device and tells every mounted
    corner and picker through a window event, so the change shows
    everywhere at once with no reload. */
export function useSoonStyle(): [SoonStyle, (s: SoonStyle) => void] {
  const [style, setStyleState] = useState<SoonStyle>(readSoonStyle);
  useEffect(() => {
    const onChange = () => setStyleState(readSoonStyle());
    window.addEventListener("dl-soon-style", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("dl-soon-style", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  const setStyle = (s: SoonStyle) => {
    try {
      window.localStorage.setItem("dl_soon_style", s);
    } catch {
      // A device that refuses storage just keeps the in page state.
    }
    setStyleState(s);
    window.dispatchEvent(new Event("dl-soon-style"));
  };
  return [style, setStyle];
}

/** Soon has one look now, the real portrait, so there is nothing
    to pick. This shows that one Soon so the member can see which
    host stands in the bottom left corner. */
export function SoonStylePicker() {
  // The list holds exactly one style; the assertion is safe by
  // construction of SOON_STYLES above.
  const o = SOON_STYLES[0]!;
  return (
    <div className="flex min-w-0 flex-col items-center gap-1.5 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-2 min-[420px]:p-3">
      <span className="block h-20 w-14 overflow-hidden rounded-xl">
        <img src={soonImg} alt="" className="block h-full w-full object-cover" />
      </span>
      <span className="text-xs leading-tight font-bold">{o.label}</span>
      <span className="text-center text-[11px] leading-tight text-[var(--dim)]">{o.note}</span>
    </div>
  );
}

/** Soon, the Tari turtle, Doorlist door host, living in the bottom
    left corner of the app, on the welcome gate and on every screen
    after joining. He is the exact supplied portrait, transparent,
    waving and holding a gold ticket. The figure sways
    in perspective while he breathes and bobs, and the portrait
    also waves and blinks. The ticket stays exactly where
    the artwork puts it, in his hand: it is never copied, lifted or
    overlaid.

    Tapping Soon himself toggles him between full size and a small
    54px peek, and the choice is remembered on the device. There is
    no separate arrow or tuck button. While the page scrolls he also
    steps down to the peek on his own and stands back up once the
    page settles, so the words moving underneath him are never
    covered mid read; a tap tuck always wins over that. Tapping the blue gem on his
    belly toggles the Welcome to Doorlist chat box: tap the gem to
    bring the text out, tap the gem again or tap the box itself to
    hide it. The gem tap target sits over the gem. On
    wide screens the box floats above him; on phone widths it sits
    beside his head instead, so neither he nor the box ever covers
    the gate join buttons or the Login link underneath them.

    Nothing is overlaid on him: no badge, no second
    ticket, no extra lettering. The corner sits clear of the bottom
    nav (aboveNav lifts it above the nav bar), and full screen sheets
    open over it. At full size he is 174px wide on wide screens and
    118px on phone widths. The size choice is a device
    preference in local storage, never a data row.

    He never covers content at rest, in two parts. Every
    scrollable screen is a flex column at least a viewport tall
    with Powered by Tari pushed to its foot, and its bottom
    padding clears the bottom nav, so the end of every page
    sits just above the nav with no big empty gap, and the
    last card ends above his peek once the footer and its gap
    are counted. And everywhere else,
    when the page settles he checks the place his full size would
    take (see zoneBlocked below): if a card, a picture or a line
    of words would sit underneath him there, he stays at his peek
    until the page moves somewhere clear, like the gap between
    two cards or the foot of the page. That pair is what keeps
    the Tari Ootle indexers card on Discover, Esmeralda row and
    Checked line included, fully readable at rest. Tapping him
    while he is tucked by the page stands him up anyway, the
    member's own choice, until the page next scrolls. */
/** Does this page element paint anything inside the given zone: a
    filled background or background image, a picture or graphic, or
    words whose own measured line boxes cross the zone. Plain layout
    boxes paint nothing and never count, so the empty gaps between
    cards are clear space Soon can stand in, and a centred line like
    Powered by Tari, whose words sit far from his corner, never
    counts just because its box spans the screen. */
function paintsInZone(
  el: Element,
  zone: { left: number; top: number; right: number; bottom: number },
): boolean {
  if (
    el.namespaceURI === "http://www.w3.org/2000/svg" ||
    el.tagName === "IMG" ||
    el.tagName === "CANVAS" ||
    el.tagName === "VIDEO"
  ) {
    return true;
  }
  const cs = window.getComputedStyle(el);
  if (
    (cs.backgroundColor !== "transparent" &&
      cs.backgroundColor !== "rgba(0, 0, 0, 0)") ||
    cs.backgroundImage !== "none"
  ) {
    return true;
  }
  const range = document.createRange();
  range.selectNodeContents(el);
  for (const r of Array.from(range.getClientRects())) {
    if (
      r.right > zone.left &&
      r.left < zone.right &&
      r.bottom > zone.top &&
      r.top < zone.bottom
    ) {
      return true;
    }
  }
  return false;
}

export function SoonCorner({
  aboveNav = false,
  hideWhenBlocked = false,
}: {
  aboveNav?: boolean;
  /* On the welcome gate the form text runs full width, so even the
     54px peek sits on top of the first words of a label or a helper
     line. There, when his place is blocked at rest he steps away
     entirely and comes back the moment the place is clear, like
     the foot of the page. Signed in screens keep the peek. */
  hideWhenBlocked?: boolean;
}) {
  const [bubbleOn, setBubbleOn] = useState(false);
  const [tucked, setTucked] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("dl_soon_tucked") === "1";
    } catch {
      return false;
    }
  });
  // While the page is moving, Soon steps down to his small peek so
  // the words scrolling underneath him are never covered mid read.
  // On the welcome gate he steps away entirely instead (see
  // hiddenNow below): even the peek covers the start of a label
  // while a form scrolls. A tuck the member chose by tapping him
  // always wins: this only ever shrinks him, and only while he is
  // untucked with his welcome box closed. The size change rides
  // the existing width transition, which reduced motion already
  // switches off.
  const [scrollTucked, setScrollTucked] = useState(false);
  // At rest he also steps down whenever the place his full size
  // would take is not clear: if a card, a picture or a line of
  // words would sit underneath the standing Soon, he stays at his
  // peek until the page moves somewhere clear. The foot of every
  // page is always clear (the reserved space there is his whole
  // height), and so are the gaps between cards, so he stands full
  // size in those places and only there. Tapping him while the
  // page has him tucked stands him up anyway, the member's own
  // choice, until the page next scrolls.
  const [zoneTucked, setZoneTucked] = useState(false);
  const [standOverride, setStandOverride] = useState(false);
  const cornerRef = useRef<HTMLDivElement | null>(null);
  const figureRef = useRef<HTMLButtonElement | null>(null);
  const bubbleRef = useRef(bubbleOn);
  bubbleRef.current = bubbleOn;

  // Would the standing Soon cover anything on this page? His full
  // size place is worked out from his anchored corner (his feet
  // and his left edge never move when he changes size) plus the
  // width and artwork the size rules in theme.css give him at this
  // screen width. A grid of points across that place is then asked
  // what the page paints there.
  const zoneBlocked = (): boolean => {
    const btn = figureRef.current;
    const corner = cornerRef.current;
    if (!btn || !corner) return false;
    const root =
      document.querySelector("main") ??
      document.querySelector(".dl-gate-clear");
    if (!root) return false;
    const vw = window.innerWidth;
    const fullW =
      vw <= 400
        ? Math.min(104, vw * 0.29)
        : vw <= 640
          ? Math.min(118, vw * 0.32)
          : Math.min(174, vw * 0.44);
    const ratio = 1710 / 1157;
    const fullH = fullW * ratio;
    const btnRect = btn.getBoundingClientRect();
    const zone = {
      left: btnRect.left,
      top: btnRect.bottom - fullH,
      right: btnRect.left + fullW,
      bottom: btnRect.bottom,
    };
    const xs = [0.1, 0.5, 0.9].map((f) => zone.left + fullW * f);
    const ys = [0.08, 0.4, 0.72].map((f) => zone.top + fullH * f);
    ys.push(zone.bottom - 3);
    for (const y of ys) {
      for (const x of xs) {
        for (const el of document.elementsFromPoint(x, y)) {
          if (corner.contains(el) || el === root || !root.contains(el)) {
            continue;
          }
          if (paintsInZone(el, zone)) return true;
        }
      }
    }
    return false;
  };
  const checkRef = useRef(zoneBlocked);
  checkRef.current = zoneBlocked;
  const runZoneCheck = () => {
    // With his welcome box open he is mid conversation: the box
    // only opens while he stands, and checking now could tuck him
    // out from under his own words.
    if (bubbleRef.current) {
      setZoneTucked(false);
      return;
    }
    setZoneTucked(checkRef.current());
  };
  const runZoneCheckRef = useRef(runZoneCheck);
  runZoneCheckRef.current = runZoneCheck;

  useEffect(() => {
    if (tucked || bubbleOn) {
      setScrollTucked(false);
      return;
    }
    let timer = 0;
    const onScroll = () => {
      setScrollTucked(true);
      setStandOverride(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setScrollTucked(false);
        runZoneCheckRef.current();
      }, 2200);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.clearTimeout(timer);
    };
  }, [tucked, bubbleOn]);

  // Keep the clear place check honest as the page changes: first
  // paint, late layout, resizes, tab switches, sheets closing and
  // fresh data all land here. Changes inside his own corner (his
  // size changing) are ignored, so the check can never chase its
  // own tail.
  useEffect(() => {
    const run = () => runZoneCheckRef.current();
    run();
    const late = window.setTimeout(run, 800);
    window.addEventListener("resize", run);
    let deb = 0;
    const obs = new MutationObserver((muts) => {
      const corner = cornerRef.current;
      if (corner && muts.every((m) => corner.contains(m.target as Node))) {
        return;
      }
      window.clearTimeout(deb);
      deb = window.setTimeout(run, 350);
    });
    obs.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
    });
    return () => {
      window.clearTimeout(late);
      window.clearTimeout(deb);
      window.removeEventListener("resize", run);
      obs.disconnect();
    };
  }, []);

  const peek = tucked || scrollTucked || (zoneTucked && !standOverride);
  // On the gate, a blocked place hides him outright, at rest and
  // while the page scrolls: even the 54px peek still covers the
  // start of a label, and while a form scrolls, lines of words
  // slide underneath that peek. So while the page is moving he
  // steps away entirely, and when the scroll settles the zone
  // check decides again. A tap to stand him up or his own
  // welcome box always wins over hiding.
  const hiddenNow =
    hideWhenBlocked &&
    (zoneTucked || scrollTucked) &&
    !tucked &&
    !bubbleOn &&
    !standOverride;

  const toggleBubble = () => {
    setBubbleOn((prev) => !prev);
  };

  const onTapFigure = () => {
    if (!tucked && peek) {
      // He is small only because the page tucked him, while
      // scrolling or because content sits in his place. The tap is
      // the member asking for him full size anyway, so he stands
      // until the page next scrolls.
      setStandOverride(true);
      return;
    }
    setStandOverride(false);
    setTucked((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("dl_soon_tucked", next ? "1" : "0");
      } catch {
        // A device that refuses storage just keeps the in-page state.
      }
      if (next) setBubbleOn(false);
      return next;
    });
  };

  // Where the blue gem sits in the portrait, as a tap target over it.
  // The target is wider and taller than the visible gem, with the
  // same centre, so it is about 42 by 35px at the 118px phone size
  // instead of about 28 by 21px. The visible gem does not move.
  const gemSpot = { left: "32%", top: "55%", width: "36%", height: "20%" };
  const aspect = "1157 / 1710";

  return (
    <div
      ref={cornerRef}
      className={`fixed left-3 z-30 flex flex-col items-start gap-2 max-[480px]:flex-row-reverse ${hiddenNow ? "invisible opacity-0 pointer-events-none" : ""}`}
      style={{
        bottom: aboveNav
          ? "calc(env(safe-area-inset-bottom, 0px) + 4.25rem)"
          : "calc(env(safe-area-inset-bottom, 0px) + 1rem)",
      }}
    >
      {bubbleOn && !peek && (
        <button
          type="button"
          aria-label="Hide the welcome message from Soon"
          onClick={() => setBubbleOn(false)}
          className="dl-soon-bubble relative rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-left shadow-lg max-[480px]:mt-3"
        >
          <span className="text-sm font-semibold whitespace-nowrap">
            Welcome to Doorlist
          </span>
          <span
            aria-hidden="true"
            className="absolute -bottom-[5px] left-6 h-2.5 w-2.5 rotate-45 border-r border-b border-[var(--border)] bg-[var(--surface)] max-[480px]:hidden"
          />
          <span
            aria-hidden="true"
            className="absolute top-5 -left-[5px] hidden h-2.5 w-2.5 rotate-45 border-b border-l border-[var(--border)] bg-[var(--surface)] max-[480px]:block"
          />
        </button>
      )}
      <div className="relative">
        <button
          ref={figureRef}
          type="button"
          aria-label={
            peek
              ? "Bring Soon, the Tari turtle, back to full size"
              : "Shrink Soon, the Tari turtle, to a small peek"
          }
          aria-pressed={peek}
          onClick={onTapFigure}
          className={`dl-soon-stage dl-soon-size dl-press block cursor-pointer ${peek ? "dl-soon-tucked" : ""}`}
          style={{ aspectRatio: aspect }}
        >
          <span className="dl-soon-figure relative block h-full w-full">
            <span className="dl-soon-breathe relative block h-full w-full">
              <img
                src={soonImg}
                alt=""
                draggable={false}
                className="block h-full w-full select-none"
              />
              <img
                src={soonImg}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="dl-soon-layer dl-soon-wave select-none"
              />
              <span
                aria-hidden="true"
                className="dl-soon-lid"
                style={{ left: "24.5%", top: "12.5%", width: "17%", height: "11.5%" }}
              />
              <span
                aria-hidden="true"
                className="dl-soon-lid"
                style={{ left: "56.5%", top: "12%", width: "17%", height: "11.5%" }}
              />
            </span>
          </span>
        </button>
        {!peek && (
          <button
            type="button"
            aria-label={
              bubbleOn
                ? "Hide the welcome message from Soon"
                : "Show the welcome message from Soon"
            }
            aria-pressed={bubbleOn}
            onClick={toggleBubble}
            className="dl-press absolute z-10 cursor-pointer rounded-full bg-transparent"
            style={gemSpot}
          >
            <span className="sr-only">Soon emerald</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** Event categories: Doorlist is for every kind of event, day or night.
    Each category carries the cover illustration that suits it best, which
    the create form preselects (the organiser can still pick another). */
export const CATEGORIES = [
  { key: "nightlife", label: "Nightlife", cover: "night" },
  { key: "web3", label: "Web3", cover: "summit" },
  { key: "conference", label: "Conference", cover: "summit" },
  { key: "meetup", label: "Meetup", cover: "meetup" },
  { key: "gig", label: "Gig", cover: "gig" },
  { key: "market", label: "Market", cover: "day" },
  { key: "workshop", label: "Workshop", cover: "meetup" },
  { key: "other", label: "Other", cover: "day" },
] as const;
export type CategoryKey = (typeof CATEGORIES)[number]["key"];
export const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(
  CATEGORIES.map((c) => [c.key, c.label]),
);

export function fmtTari(n: number): string {
  const r = Math.round(n * 100) / 100;
  return `${r.toLocaleString(undefined, { maximumFractionDigits: 2 })} TARI`;
}

export function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}
export function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export type AvatarGender = "male" | "female";
export type AvatarStyle =
  | "upload"
  | "m-classic"
  | "m-waves"
  | "m-cap"
  | "m-locs"
  | "f-bob"
  | "f-curls"
  | "f-ponytail"
  | "f-braids";
export type FrameKind = "none" | "bronze" | "silver" | "gold" | "vip";

export const AVATAR_GENDERS: { key: AvatarGender; label: string }[] = [
  { key: "male", label: "Male" },
  { key: "female", label: "Female" },
];

/** The looks on offer for each choice. Every person look is its own
    drawn character: its own skin tone, hair, face and outfit, never
    another look renamed. Upload sits in both lists: the member picks
    a real photo of their own instead of a drawn look. */
export const AVATAR_LOOKS: Record<
  AvatarGender,
  { key: AvatarStyle; label: string }[]
> = {
  male: [
    { key: "m-classic", label: "Classic" },
    { key: "m-waves", label: "Waves" },
    { key: "m-cap", label: "Cap" },
    { key: "m-locs", label: "Locs" },
    { key: "upload", label: "Upload" },
  ],
  female: [
    { key: "f-bob", label: "Bob" },
    { key: "f-curls", label: "Curls" },
    { key: "f-ponytail", label: "Ponytail" },
    { key: "f-braids", label: "Braids" },
    { key: "upload", label: "Upload" },
  ],
};

export const AVATAR_STYLE_LABEL: Record<string, string> = {
  upload: "Upload",
  "m-classic": "Classic",
  "m-waves": "Waves",
  "m-cap": "Cap",
  "m-locs": "Locs",
  "f-bob": "Bob",
  "f-curls": "Curls",
  "f-ponytail": "Ponytail",
  "f-braids": "Braids",
};

/** Which side of the studio a saved style belongs to. Upload counts
    as male here only as a picker default; the photo itself renders
    the same for everyone. */
export function avatarGenderOf(style: string): AvatarGender {
  return style.startsWith("f-") ? "female" : "male";
}

/** Reads a photo the member picked into the pieces the save actions
    take: the base64 body on its own, its type, and a data URL the
    picker can preview straight away, before anything is saved. Big
    phone photos are drawn down to at most 512px on a canvas first,
    so uploads stay small and fast on every connection. */
export function readAvatarPhoto(
  file: File,
): Promise<{ dataBase64: string; mimeType: string; previewUrl: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const max = 512;
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const side = Math.min(w, h);
        const canvas = document.createElement("canvas");
        canvas.width = side;
        canvas.height = side;
        const cx = canvas.getContext("2d");
        if (!cx) throw new Error("no canvas");
        cx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, side, side);
        const mimeType =
          file.type === "image/png" ? "image/png" : file.type === "image/webp" ? "image/webp" : "image/jpeg";
        const dataUrl = canvas.toDataURL(mimeType, 0.88);
        URL.revokeObjectURL(url);
        resolve({
          dataBase64: dataUrl.split(",")[1] ?? "",
          mimeType,
          previewUrl: dataUrl,
        });
      } catch (e) {
        URL.revokeObjectURL(url);
        reject(e instanceof Error ? e : new Error("photo read failed"));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("photo read failed"));
    };
    img.src = url;
  });
}

/** A mini Soon standing beside a profile photo. He is the exact
    supplied realistic portrait, small and transparent, and he waves:
    the clipped waving hand layer and the gentle bob run on the same
    keyframes as the big Soon in the corner. He only ever appears
    beside a photo the member uploaded themselves. */
export function MiniSoon({ size }: { size: number }) {
  const s = Math.max(20, Math.round(size * 0.52));
  return (
    <span
      aria-hidden="true"
      className="dl-mini-soon pointer-events-none absolute z-10 block"
      style={{ width: s, height: s * (1710 / 1157), right: -s * 0.34, bottom: -s * 0.1 }}
    >
      <img src={soonImg} alt="" draggable={false} className="block h-full w-full select-none" />
      <img
        src={soonImg}
        alt=""
        aria-hidden="true"
        draggable={false}
        className="dl-soon-layer dl-soon-wave select-none"
      />
    </span>
  );
}

const FRAME_GRADIENTS: Record<string, string> = {
  bronze: "linear-gradient(135deg,#b0763a,#e0a05c,#8a5527)",
  silver: "linear-gradient(135deg,#9aa3ad,#e8edf2,#7c8794)",
  gold: "linear-gradient(135deg,#c9930a,#ffe066,#a87408)",
  vip: "linear-gradient(135deg,#ff5a4e,#c6f24e,#7c5cff)",
};

type PersonLook = {
  skin: string;
  skinShade: string;
  hair: string;
  hairDark: string;
  hairKind: "classic" | "waves" | "cap" | "locs" | "bob" | "curls" | "ponytail" | "braids";
  outfitKind: "tee" | "hoodie" | "jacket" | "blouse" | "dress" | "shirt";
  outfitSat: number;
  outfitLight: number;
  grin?: boolean;
  blush?: boolean;
  lips?: boolean;
  glasses?: boolean;
  beard?: boolean;
  earrings?: boolean;
  necklace?: boolean;
};

const PERSON_LOOKS: Record<string, PersonLook> = {
  "m-classic": {
    skin: "#f2c09a", skinShade: "#d99e6f", hair: "#2b2118", hairDark: "#1d150e",
    hairKind: "classic", outfitKind: "tee", outfitSat: 65, outfitLight: 42,
  },
  "m-waves": {
    skin: "#8d5a33", skinShade: "#6f4423", hair: "#14100c", hairDark: "#050403",
    hairKind: "waves", outfitKind: "hoodie", outfitSat: 45, outfitLight: 34,
    glasses: true,
  },
  "m-cap": {
    skin: "#c68863", skinShade: "#a06a45", hair: "#3a2417", hairDark: "#241509",
    hairKind: "cap", outfitKind: "jacket", outfitSat: 55, outfitLight: 30,
    grin: true,
  },
  "m-locs": {
    skin: "#6f4423", skinShade: "#54300f", hair: "#17110b", hairDark: "#0d0906",
    hairKind: "locs", outfitKind: "shirt", outfitSat: 60, outfitLight: 48,
    beard: true,
  },
  "f-bob": {
    skin: "#ffd9b3", skinShade: "#eebd8d", hair: "#4a2c14", hairDark: "#331d0c",
    hairKind: "bob", outfitKind: "blouse", outfitSat: 70, outfitLight: 55,
    earrings: true, lips: true, blush: true,
  },
  "f-curls": {
    skin: "#9c6642", skinShade: "#7d4e2c", hair: "#1d130b", hairDark: "#0f0a06",
    hairKind: "curls", outfitKind: "dress", outfitSat: 75, outfitLight: 40,
    earrings: true, necklace: true, lips: true, blush: true, grin: true,
  },
  "f-ponytail": {
    skin: "#f2c09a", skinShade: "#d99e6f", hair: "#7a4a21", hairDark: "#5c3515",
    hairKind: "ponytail", outfitKind: "hoodie", outfitSat: 50, outfitLight: 38,
    earrings: true, blush: true,
  },
  "f-braids": {
    skin: "#7c4a21", skinShade: "#5f3715", hair: "#120d08", hairDark: "#070402",
    hairKind: "braids", outfitKind: "jacket", outfitSat: 65, outfitLight: 36,
    earrings: true, lips: true, blush: true,
  },
};

/** One drawn person. The outfit colour follows the member's chosen
    hue, so two members with the same look still read as themselves;
    the hair, face and outfit cut are fixed per look. */
function PersonAvatar({
  look,
  hue,
  size,
}: {
  look: PersonLook;
  hue: number;
  size: number;
}) {
  const outfit = `hsl(${hue} ${look.outfitSat}% ${look.outfitLight}%)`;
  const outfitShade = `hsl(${hue} ${look.outfitSat}% ${Math.max(12, look.outfitLight - 12)}%)`;
  const capMain = `hsl(${hue} 75% 50%)`;
  const capDark = `hsl(${hue} 75% 36%)`;
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true">
      <rect width="48" height="48" fill={`hsl(${hue} 65% 80%)`} />
      {/* hair that falls behind the head and shoulders */}
      {look.hairKind === "bob" && (
        <path d="M12.5 33.5 V19 a11.5 11.5 0 0 1 23 0 V33.5 Z" fill={look.hair} />
      )}
      {look.hairKind === "curls" && (
        <g fill={look.hair}>
          <circle cx="13" cy="17" r="4.6" />
          <circle cx="16.5" cy="10.5" r="5" />
          <circle cx="24" cy="8.2" r="5.4" />
          <circle cx="31.5" cy="10.5" r="5" />
          <circle cx="35" cy="17" r="4.6" />
          <circle cx="12.6" cy="24" r="4" />
          <circle cx="35.4" cy="24" r="4" />
        </g>
      )}
      {look.hairKind === "locs" && (
        <g fill={look.hair}>
          <rect x="12.6" y="13" width="4.2" height="20" rx="2.1" />
          <rect x="31.2" y="13" width="4.2" height="20" rx="2.1" />
        </g>
      )}
      {look.hairKind === "ponytail" && (
        <path
          d="M32.5 11 q7.5 2.5 6.8 11.5 q-0.5 7.5 -4.5 11 l-2.6 -6.5 q3 -7.5 1 -15.5 Z"
          fill={look.hair}
        />
      )}
      {/* outfit */}
      <path
        d="M7 48 C8.5 37.5 15.5 32.5 24 32.5 C32.5 32.5 39.5 37.5 41 48 Z"
        fill={outfit}
      />
      {look.outfitKind === "tee" && (
        <path d="M19.5 33 a4.5 3 0 0 0 9 0 l0 2.2 a4.5 3 0 0 1 -9 0 Z" fill={outfitShade} />
      )}
      {look.outfitKind === "hoodie" && (
        <>
          <path d="M17 34.2 a7 5 0 0 1 14 0 l0 2.6 a7 5 0 0 0 -14 0 Z" fill={outfitShade} />
          <path d="M21.5 35.5 l-0.5 3.8 M26.5 35.5 l0.5 3.8" stroke="#f6f1e7" strokeWidth="1.2" strokeLinecap="round" />
          <rect x="18" y="42" width="12" height="5" rx="1.6" fill={outfitShade} opacity="0.55" />
        </>
      )}
      {look.outfitKind === "jacket" && (
        <>
          <path d="M24 34.5 V48" stroke={outfitShade} strokeWidth="1.5" />
          <path d="M19 32.8 L24 38 L29 32.8 L27 32.2 L24 35.2 L21 32.2 Z" fill={outfitShade} />
        </>
      )}
      {look.outfitKind === "shirt" && (
        <>
          <path d="M19.5 32.8 L24 37.2 L28.5 32.8 L26.8 32.2 L24 34.8 L21.2 32.2 Z" fill="#f6f1e7" opacity="0.92" />
          <circle cx="24" cy="40.5" r="0.85" fill={outfitShade} />
          <circle cx="24" cy="44.5" r="0.85" fill={outfitShade} />
        </>
      )}
      {look.outfitKind === "blouse" && (
        <path d="M19 32.9 a5 3.6 0 0 0 10 0 Z" fill={look.skin} />
      )}
      {look.outfitKind === "dress" && (
        <>
          <path d="M20 32.8 L24 38.2 L28 32.8 L26.5 32.3 L24 36 L21.5 32.3 Z" fill={look.skin} />
          <rect x="13" y="43.5" width="22" height="2.1" fill={outfitShade} opacity="0.5" />
        </>
      )}
      {/* neck and head */}
      <rect x="21.6" y="26" width="4.8" height="7.5" rx="1.6" fill={look.skinShade} />
      <circle cx="14.4" cy="21" r="1.7" fill={look.skin} />
      <circle cx="33.6" cy="21" r="1.7" fill={look.skin} />
      <circle cx="24" cy="20" r="9.6" fill={look.skin} />
      {look.earrings && (
        <g fill="#ffd166" stroke="#d99a16" strokeWidth="0.4">
          <circle cx="14.4" cy="24.6" r="1.05" />
          <circle cx="33.6" cy="24.6" r="1.05" />
        </g>
      )}
      {/* face */}
      {look.blush && (
        <g fill="#ff9d8a" opacity="0.45">
          <ellipse cx="17.6" cy="24.4" rx="1.7" ry="1.05" />
          <ellipse cx="30.4" cy="24.4" rx="1.7" ry="1.05" />
        </g>
      )}
      <path d="M18.6 17.5 q1.7 -1.1 3.4 -0.2" stroke={look.hairDark} strokeWidth="0.9" fill="none" strokeLinecap="round" />
      <path d="M26 17.3 q1.7 -0.9 3.4 0.2" stroke={look.hairDark} strokeWidth="0.9" fill="none" strokeLinecap="round" />
      <ellipse cx="20.3" cy="20.4" rx="1.25" ry="1.5" fill="#241f31" />
      <ellipse cx="27.7" cy="20.4" rx="1.25" ry="1.5" fill="#241f31" />
      <circle cx="20.7" cy="19.8" r="0.45" fill="#ffffff" />
      <circle cx="28.1" cy="19.8" r="0.45" fill="#ffffff" />
      <path d="M24 21.6 q0.9 1.6 0 2.6" stroke={look.skinShade} strokeWidth="0.8" fill="none" strokeLinecap="round" />
      {look.beard && (
        <path d="M16.4 25.8 a7.6 6.4 0 0 0 15.2 0 a9.4 5.2 0 0 1 -15.2 0 Z" fill={look.hair} opacity="0.95" />
      )}
      {look.grin ? (
        <path d="M20.8 25.4 q3.2 2.7 6.4 0 q-0.7 2.9 -3.2 2.9 q-2.5 0 -3.2 -2.9 Z" fill="#8a4632" />
      ) : (
        <path
          d="M21 25.6 q3 2.2 6 0"
          stroke={look.lips ? "#b3543f" : "#8a5a3b"}
          strokeWidth="1.3"
          fill="none"
          strokeLinecap="round"
        />
      )}
      {look.glasses && (
        <g stroke="#241f31" strokeWidth="1.1" fill="rgba(255,255,255,0.08)">
          <rect x="16.6" y="18" width="6.8" height="5.2" rx="2.2" />
          <rect x="24.6" y="18" width="6.8" height="5.2" rx="2.2" />
          <path d="M23.4 19.8 h1.2" fill="none" />
        </g>
      )}
      {look.necklace && (
        <>
          <path d="M20 34.6 a4.6 4.2 0 0 0 8 0" stroke="#ffd166" strokeWidth="0.9" fill="none" />
          <circle cx="24" cy="38.9" r="1.15" fill="#ffd166" stroke="#d99a16" strokeWidth="0.4" />
        </>
      )}
      {/* hair over the top of the head, per look */}
      {look.hairKind === "classic" && (
        <path d="M14.6 19.5 c-0.4 -6.2 4 -10.6 9.4 -10.6 c5.4 0 9.8 4.4 9.4 10.6 c-1.6 -2.8 -4.4 -4.2 -9.4 -4.2 c-5 0 -7.8 1.4 -9.4 4.2 Z" fill={look.hair} />
      )}
      {look.hairKind === "waves" && (
        <path
          d="M14.6 19.8 c-0.5 -6.4 4 -10.8 9.4 -10.8 c5.4 0 9.9 4.4 9.4 10.8 c-0.9 -1.7 -2 -2.5 -3.4 -2.2 c0.2 0.9 -0.8 1.7 -1.9 1.3 c-0.9 -0.3 -1.1 -1.2 -2.1 -1 c0.3 1 -0.7 1.9 -1.8 1.5 c-1 -0.4 -1.3 -1.3 -2.3 -1.2 c0.2 0.8 -0.6 1.5 -1.6 1.3 c-0.9 -0.2 -1.4 -0.9 -1.7 -1.7 Z"
          fill={look.hair}
        />
      )}
      {look.hairKind === "cap" && (
        <>
          <rect x="14.4" y="17.5" width="2.1" height="5" rx="1" fill={look.hair} />
          <rect x="31.5" y="17.5" width="2.1" height="5" rx="1" fill={look.hair} />
          <path d="M14.8 17.6 a9.2 7.8 0 0 1 18.4 0 Z" fill={capMain} />
          <path d="M13.6 17.6 h20.8 a1.7 1.7 0 0 1 -1.7 3.4 h-17.4 a1.7 1.7 0 0 1 -1.7 -3.4 Z" fill={capDark} />
          <circle cx="24" cy="10" r="1.15" fill={capDark} />
        </>
      )}
      {look.hairKind === "locs" && (
        <>
          <path d="M14.6 19 c-0.3 -6 4.1 -10.2 9.4 -10.2 c5.3 0 9.7 4.2 9.4 10.2 c-2.4 -2.4 -5.4 -3.4 -9.4 -3.4 c-4 0 -7 1 -9.4 3.4 Z" fill={look.hair} />
          <rect x="13" y="16.5" width="3.4" height="16.5" rx="1.7" fill={look.hair} />
          <rect x="31.6" y="16.5" width="3.4" height="16.5" rx="1.7" fill={look.hair} />
          <path d="M14.7 20 v10 M33.3 20 v10" stroke={look.hairDark} strokeWidth="0.7" />
        </>
      )}
      {look.hairKind === "bob" && (
        <path d="M13.8 20 c0 -6.6 4.6 -11.2 10.2 -11.2 c5.6 0 10.2 4.6 10.2 11.2 c-1.8 -3.2 -4.8 -4.8 -10.2 -4.8 c-5.4 0 -8.4 1.6 -10.2 4.8 Z" fill={look.hair} />
      )}
      {look.hairKind === "curls" && (
        <g fill={look.hair}>
          <circle cx="16.8" cy="13.8" r="3.6" />
          <circle cx="21.2" cy="11" r="4" />
          <circle cx="26.4" cy="10.8" r="4.1" />
          <circle cx="31" cy="13.4" r="3.6" />
          <circle cx="15" cy="18.6" r="3" />
          <circle cx="33" cy="18.6" r="3" />
        </g>
      )}
      {look.hairKind === "ponytail" && (
        <>
          <circle cx="33.8" cy="9.6" r="3.4" fill={look.hair} />
          <path d="M14.6 19.5 c-0.4 -6.2 4 -10.6 9.4 -10.6 c5.4 0 9.8 4.4 9.4 10.6 c-1.8 -3 -4.6 -4.4 -9.4 -4.4 c-4.8 0 -7.6 1.4 -9.4 4.4 Z" fill={look.hair} />
        </>
      )}
      {look.hairKind === "braids" && (
        <>
          <path d="M13.8 20 c0 -6.6 4.6 -11.2 10.2 -11.2 c5.6 0 10.2 4.6 10.2 11.2 c-1.8 -3.2 -4.8 -4.8 -10.2 -4.8 c-5.4 0 -8.4 1.6 -10.2 4.8 Z" fill={look.hair} />
          <g fill={look.hair}>
            <ellipse cx="15" cy="23.5" rx="1.9" ry="2.3" />
            <ellipse cx="14.2" cy="27.8" rx="1.9" ry="2.3" />
            <ellipse cx="15" cy="32.1" rx="1.9" ry="2.3" />
            <ellipse cx="14.4" cy="36.2" rx="1.8" ry="2.1" />
            <ellipse cx="33" cy="23.5" rx="1.9" ry="2.3" />
            <ellipse cx="33.8" cy="27.8" rx="1.9" ry="2.3" />
            <ellipse cx="33" cy="32.1" rx="1.9" ry="2.3" />
            <ellipse cx="33.6" cy="36.2" rx="1.8" ry="2.1" />
          </g>
          <circle cx="14.4" cy="39.4" r="1.25" fill="#ffd166" />
          <circle cx="33.6" cy="39.4" r="1.25" fill="#ffd166" />
        </>
      )}
    </svg>
  );
}

export function Avatar({
  name,
  style,
  hue,
  frame = "none",
  size = 44,
  going = false,
  imageUrl = "",
  previewUrl = "",
}: {
  name: string;
  style: AvatarStyle;
  hue: number;
  frame?: string;
  size?: number;
  going?: boolean;
  imageUrl?: string;
  previewUrl?: string;
}) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
  const ring = going
    ? "0 0 0 2px var(--bg), 0 0 0 4px var(--lime)"
    : undefined;
  const frameBg = frame !== "none" ? FRAME_GRADIENTS[frame] : undefined;
  const person = PERSON_LOOKS[style];
  const photo = previewUrl || imageUrl;
  const hasPhoto = style === "upload" && photo !== "";

  let inner: React.ReactNode;
  if (hasPhoto) {
    inner = (
      <img
        src={photo}
        alt=""
        draggable={false}
        className="block select-none object-cover"
        style={{ width: size, height: size }}
      />
    );
  } else if (person) {
    inner = <PersonAvatar look={person} hue={hue} size={size} />;
  } else if (style === "upload") {
    inner = (
      <span
        className="flex flex-col items-center justify-center font-display font-bold text-white"
        style={{
          width: size,
          height: size,
          background: `linear-gradient(150deg, hsl(${hue} 70% 52%), hsl(${(hue + 60) % 360} 70% 38%))`,
          fontSize: size * 0.34,
          textShadow: "0 1px 3px rgba(0,0,0,0.4)",
        }}
      >
        {initials || "?"}
      </span>
    );
  } else {
    inner = (
      <span
        className="flex items-center justify-center font-display font-bold text-white"
        style={{
          width: size,
          height: size,
          background: `conic-gradient(from 210deg, hsl(${hue} 85% 55%), hsl(${(hue + 70) % 360} 85% 50%), hsl(${(hue + 160) % 360} 80% 45%), hsl(${hue} 85% 55%))`,
          fontSize: size * 0.36,
          textShadow: "0 1px 3px rgba(0,0,0,0.4)",
        }}
      >
        {initials || "?"}
      </span>
    );
  }

  return (
    <span
      className="relative inline-flex shrink-0"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span
        className="block overflow-hidden rounded-full"
        style={{
          width: size,
          height: size,
          boxShadow: ring,
          background: frameBg,
          padding: frameBg ? 2.5 : 0,
        }}
      >
        <span className="block overflow-hidden rounded-full">{inner}</span>
      </span>
      {hasPhoto && <MiniSoon size={size} />}
    </span>
  );
}

/** The exact text a ticket QR encodes. Door mode decodes this payload back
    to the bare ticket code before checking it against the ledger. */
export function ticketQrPayload(code: string): string {
  return `DOORLIST:TICKET:${code}`;
}

export function ticketCodeFromQr(text: string): string {
  const t = text.trim().toUpperCase();
  const prefix = "DOORLIST:TICKET:";
  return t.startsWith(prefix) ? t.slice(prefix.length) : t;
}

/** Wallet price: 25% off for buyers with a linked Tari wallet. Mirrors the
    server rule in actions.ts, which is the one that actually charges. */
export function walletPriceOf(priceTari: number): number {
  return Math.round(priceTari * 0.75 * 100) / 100;
}

/** A real, scannable QR code (ISO QR, error correction level M) encoding the
    ticket payload above. Any standard scanner reads it; Doorlist door mode
    reads it with the camera and checks the code it carries. */
export function QrPattern({ code, size = 132 }: { code: string; size?: number }) {
  let modules: { size: number; data: Uint8Array } | null = null;
  try {
    const qr = QRCode.create(ticketQrPayload(code), {
      errorCorrectionLevel: "M",
    });
    modules = qr.modules;
  } catch {
    modules = null;
  }
  if (!modules) {
    return (
      <div
        className="flex items-center justify-center rounded-lg bg-white text-center"
        style={{ width: size, height: size, padding: 8 }}
        role="img"
        aria-label={`Ticket code ${code}`}
      >
        <span className="text-xs font-bold break-all text-[#14101f]">{code}</span>
      </div>
    );
  }
  const quiet = 4;
  const total = modules.size + quiet * 2;
  const rects: React.ReactNode[] = [];
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (modules.data[y * modules.size + x]) {
        rects.push(
          <rect
            key={`${x}-${y}`}
            x={x + quiet}
            y={y + quiet}
            width={1.02}
            height={1.02}
            fill="#14101f"
          />,
        );
      }
    }
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label={`Scannable QR code for ticket ${code}`}
      className="rounded-lg bg-white"
      shapeRendering="crispEdges"
    >
      {rects}
    </svg>
  );
}

/** The Doorlist wordmark. The D is drawn as a door: an arched, glossy
    coral panel with a gold doorknob, sized to sit on the text baseline
    like a capital letter. The rest of the name is glossy gradient type
    (theme.css dl-wordmark classes) with a top sheen and a soft depth
    shadow. Decorative: the surrounding heading or label carries the
    accessible name. */
export function Wordmark({ size = 28 }: { size?: number }) {
  const gid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const doorH = size * 0.94;
  const doorW = doorH * (30 / 48);
  return (
    <span className="dl-wordmark" style={{ fontSize: size }} aria-hidden="true">
      <svg
        className="dl-wordmark-door"
        width={doorW}
        height={doorH}
        viewBox="5 0 30 48"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`wd-${gid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ff8a5c" />
            <stop offset="0.45" stopColor="#ff4d3d" />
            <stop offset="1" stopColor="#c22e20" />
          </linearGradient>
          <linearGradient id={`wk-${gid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff3c4" />
            <stop offset="0.55" stopColor="#ffd166" />
            <stop offset="1" stopColor="#d99a16" />
          </linearGradient>
        </defs>
        <path
          d="M7 46.5 V21 a13 13 0 0 1 26 0 V46.5 Z"
          fill={`url(#wd-${gid})`}
        />
        <path
          d="M10.6 43.9 V21.6 a9.4 9.4 0 0 1 18.8 0 V43.9"
          fill="none"
          stroke="rgba(255,255,255,0.38)"
          strokeWidth="1.6"
        />
        <path
          d="M7 46.5 V21 a13 13 0 0 1 7.5-11.9"
          fill="none"
          stroke="rgba(255,255,255,0.55)"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="27.6" cy="29" r="2.7" fill={`url(#wk-${gid})`} />
        <circle cx="26.8" cy="28.2" r="0.9" fill="#fff8dd" />
      </svg>
      <span className="dl-wordmark-text" data-text="oorlist">
        oorlist
      </span>
    </span>
  );
}

/** The Doorlist mark, alive, in four beats on one loop: a red carpet
    rolls out from the threshold, the door (carrying the gold D emblem)
    swings open, the disco lights switch on inside the doorway only,
    and the view zooms through the doorway like walking into the party.
    Pure CSS motion (theme.css dl-logo classes), off under reduced
    motion, where it rests with the door half open and the lights on. */
export function AnimatedLogo({ size = 44 }: { size?: number }) {
  const u = size / 96;
  return (
    <div
      className="dl-logo"
      style={{ width: size, height: size, borderRadius: size * 0.26 }}
      role="img"
      aria-label="Doorlist logo: a red carpet leads to a door that opens onto disco lights"
    >
      <div className="dl-logo-zoom" aria-hidden="true">
        <div className="dl-logo-room">
          <div className="dl-logo-lights">
            <div className="dl-logo-beam dl-logo-beam-a" />
            <div className="dl-logo-beam dl-logo-beam-b" />
            <div className="dl-logo-ball">
              {Array.from({ length: 12 }).map((_, i) => (
                <span
                  key={i}
                  className="dl-logo-ball-dot"
                  style={{
                    left: `${8 + (i % 4) * 26}%`,
                    top: `${10 + Math.floor(i / 4) * 30}%`,
                    width: 2.6 * u + 1,
                    height: 2.6 * u + 1,
                  }}
                />
              ))}
            </div>
            <div className="dl-logo-glow" />
            {[
              { left: "16%", top: "30%", delay: "0s" },
              { left: "80%", top: "22%", delay: "0.7s" },
              { left: "66%", top: "54%", delay: "1.3s" },
              { left: "24%", top: "60%", delay: "1.8s" },
              { left: "86%", top: "64%", delay: "0.4s" },
            ].map((s, i) => (
              <span
                key={i}
                className="dl-logo-spark"
                style={{
                  left: s.left,
                  top: s.top,
                  width: 2.4 * u + 1,
                  height: 2.4 * u + 1,
                  animationDelay: s.delay,
                }}
              />
            ))}
            <div className="dl-logo-floor">
              {[0, 1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  className="dl-logo-spot"
                  style={{ animationDelay: `${i * 0.36}s` }}
                />
              ))}
            </div>
          </div>
          <div className="dl-logo-frame">
            <div className="dl-logo-door">
              <span
                className="dl-logo-mark"
                style={{
                  width: 21 * u,
                  height: 21 * u,
                  fontSize: 12 * u,
                }}
              >
                D
              </span>
              <span className="dl-logo-knob" />
            </div>
          </div>
        </div>
        <div className="dl-logo-carpet" />
      </div>
    </div>
  );
}

let hatchMapsLoad: Promise<void> | null = null;

/** Loads the bundled map library once, on first use. The dynamic
 *  import keeps MapLibre out of the cold launch path; the library
 *  registers itself as globalThis.HatchMaps, which is what
 *  map_helpers.mjs reads. Rejects when it cannot load so the caller
 *  can show its fallback panel. */
function loadHatchMaps(): Promise<void> {
  if ((globalThis as { HatchMaps?: unknown }).HatchMaps) {
    return Promise.resolve();
  }
  if (!hatchMapsLoad) {
    hatchMapsLoad = import("./assets/hatch-maps.js").then(() => undefined);
  }
  return hatchMapsLoad;
}

export function VenueMap({
  places,
  rowsRef,
  height = 300,
}: {
  places: PlaceRef[];
  rowsRef: React.RefObject<(HTMLElement | null)[]>;
  height?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!containerRef.current || places.length === 0) return;
    let cancelled = false;
    const rows = (rowsRef.current ?? []).filter(
      (r): r is HTMLElement => r != null,
    );
    // Load the map library only now that a map is really on screen,
    // then mount. Any failure lands on the same fallback panel as an
    // unsupported device.
    void (async () => {
      try {
        await loadHatchMaps();
        if (cancelled || !containerRef.current) return;
        mountPlaceListMap(
          containerRef.current,
          { places, rows, baseStyle: "dark" },
          () => {
            if (!cancelled) setUnavailable(true);
          },
        );
      } catch {
        if (!cancelled) setUnavailable(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Mount once per place set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places.map((p) => `${p.lat},${p.lng}`).join("|")]);

  if (places.length === 0) return null;
  if (unavailable) {
    return (
      <div
        className="flex items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] px-4 text-center text-sm text-[var(--dim)]"
        style={{ height }}
      >
        Map unavailable here. The venue list below has directions for every
        event.
      </div>
    );
  }
  return (
    <div className="relative">
      <div
        ref={containerRef}
        className="w-full overflow-hidden rounded-2xl border border-[var(--border)]"
        style={{ height }}
        aria-label="Map of event venues"
      />
      {loading && (
        <div
          className="absolute inset-0 flex items-center justify-center rounded-2xl bg-[var(--surface-2)] text-sm text-[var(--dim)]"
          role="status"
        >
          Loading the map…
        </div>
      )}
    </div>
  );
}
