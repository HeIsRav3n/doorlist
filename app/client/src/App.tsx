import { useEffect, useMemo, useRef, useState } from "react";
import {
useMutation,
useQuery,
useQueryClient,
} from "@tanstack/react-query";
import { SafeAreaTopScrim } from "./safe-area";
import { FIELDS } from "./fields";
import { api, setSessionToken, clearSessionToken, type ApiResponse } from "./api";
import {
AnimatedLogo,
Avatar,
AVATAR_GENDERS,
AVATAR_LOOKS,
AVATAR_STYLE_LABEL,
CATEGORIES,
CATEGORY_LABEL,
COVERS,
HERO,
QrPattern,
SOON_IMG,
SoonCorner,
SoonStylePicker,
VenueMap,
Wordmark,
avatarGenderOf,
fmtDate,
fmtTari,
fmtTime,
readAvatarPhoto,
ticketCodeFromQr,
type AvatarGender,
type AvatarStyle,
type CategoryKey,
type CoverKey,
} from "./components";
import {
mapsDirectionsUrl,
mapsSearchUrl,
} from "./map_helpers.mjs";
import { decodeQrImageData, getBarcodeDetector } from "./qr-scan";
import {
  buildBuyTicketInstruction,
  buildCreateEventInstruction,
  buildDepositInstruction,
  buildPutLastOnWorkspace,
  buildWithdrawInstruction,
} from "./tari-instructions";
import { classifyDryRunError, withTimeout } from "./dry-run";
import {
  demoEpochWindow,
  freshDemoEpochWindow,
  readDemoEventEpoch,
  recordDemoEventEpoch,
} from "./demo-event";
import {
  BuyGuard,
  buyAppTicket,
  buyOnChainOrFail,
  decideBuyPath,
  onChainTicketPrice,
} from "./buy-ticket";
import type { PlaceRef } from "./components";

type EventT = ApiResponse<typeof api, "listEvents">["events"][number];
type RefEventT =
  ApiResponse<typeof api, "listReferenceEvents">["events"][number];
type TicketT = ApiResponse<typeof api, "listMyTickets">["tickets"][number];
type FriendT = ApiResponse<typeof api, "listFriends">["friends"][number];
type ProfileT = NonNullable<
  ApiResponse<typeof api, "getProfile">["profile"]
>;

function placeOf(ev: EventT): PlaceRef {
  return {
    label: ev.title,
    venue: ev.venueName,
    address: ev.address,
    locality: ev.locality,
    lat: ev.lat ?? undefined,
    lng: ev.lng ?? undefined,
  };
}

function Chip({
  children,
  tone = "dim",
}: {
  children: React.ReactNode;
  tone?: "dim" | "coral" | "lime" | "plum";
}) {
  const styles: Record<string, React.CSSProperties> = {
    dim: { background: "var(--surface-2)", color: "var(--dim)" },
    coral: { background: "var(--accent)", color: "#fff" },
    lime: { background: "var(--lime-bright)", color: "#14101f" },
    plum: { background: "var(--plum)", color: "#f6f1e7" },
  };
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold"
      style={styles[tone]}
    >
      {children}
    </span>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="font-display mt-6 mb-2 text-lg font-semibold">{children}</h3>
  );
}

export function App() {
  const [tab, setTab] = useState<
    "discover" | "tickets" | "map" | "friends" | "tari" | "organiser"
  >("discover");
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const openGuide = () => {
    setShowProfile(false);
    setShowGuide(true);
  };
  const [mapEventId, setMapEventId] = useState<number | null>(null);

  const profileQ = useQuery({
    queryKey: ["profile"],
    queryFn: () => api.getProfile({}),
  });
  const eventsQ = useQuery({
    queryKey: ["events"],
    queryFn: () => api.listEvents({}),
  });
  const ticketsQ = useQuery({
    queryKey: ["tickets"],
    queryFn: () => api.listMyTickets({}),
  });
  const friendsQ = useQuery({
    queryKey: ["friends"],
    queryFn: () => api.listFriends({}),
  });
  const collectiblesQ = useQuery({
    queryKey: ["collectibles"],
    queryFn: () => api.listCollectibles({}),
  });

  const profile = profileQ.data?.profile ?? null;
  const signedIn = profile !== null && profile.accountId !== null;

  const promptJoin = () => {
    setShowProfile(true);
  };
  const events = eventsQ.data?.events ?? [];
  const tickets = ticketsQ.data?.tickets ?? [];
  const friends = friendsQ.data?.friends ?? [];
  const collectibles = collectiblesQ.data?.collectibles ?? [];
  const selectedEvent =
    events.find((e) => e.id === selectedEventId) ?? null;

  const openEventOnMap = (id: number) => {
    setMapEventId(id);
    setSelectedEventId(null);
    setTab("map");
  };

  if (profileQ.isPending) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[var(--bg)] px-6 text-[var(--text)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <AnimatedLogo size={72} />
        <p className="text-sm text-[var(--dim)]">Opening Doorlist…</p>
      </div>
    );
  }

  if (!signedIn) {
    return (
      <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)]">
        <SafeAreaTopScrim backgroundColor="var(--bg)" />
        <WelcomeGate onGuide={openGuide} />
        <SoonCorner hideWhenBlocked />
        {showGuide && <WalletGuideSheet onClose={() => setShowGuide(false)} />}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />

      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/90 px-3 pt-3 pb-2 backdrop-blur-md sm:px-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 sm:gap-3 xl:max-w-6xl">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <AnimatedLogo size={48} />
            <div className="min-w-0">
              <Wordmark size={27} />
              <p className="mt-0.5 truncate text-xs text-[var(--dim)]">
                Find it. Book it. Walk in.
              </p>
            </div>
          </div>
          {profile && (
            <button
              type="button"
              aria-label="Open your profile and avatar studio"
              onClick={() => setShowProfile(true)}
              className="flex shrink-0 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] py-1 pr-3 pl-1"
            >
              <Avatar
                name={profile.displayName}
                style={profile.avatarStyle}
                hue={profile.avatarHue}
                frame={profile.frame}
                size={34}
                imageUrl={profile.avatarImageUrl}
              />
              <span className="max-w-20 truncate text-sm font-semibold min-[380px]:max-w-28 sm:max-w-36">
                {profile.displayName}
              </span>
            </button>
          )}
        </div>
      </header>

      {/* dl-main-clear is a flex column at least a viewport tall,
          and Powered by Tari carries mt-auto, so on a short page
          it sits at the foot just above the nav instead of
          floating in the middle of a tall empty gap. */}
      <main key={tab} className="dl-view dl-main-clear mx-auto w-full max-w-5xl px-4 sm:px-6 lg:px-8 xl:max-w-6xl">
        {tab === "discover" && (
          <Discover
            events={events}
            loading={eventsQ.isPending}
            profile={profile}
            onOpen={(id) => setSelectedEventId(id)}
            onCreate={() => setShowCreate(true)}
            needsProfile={promptJoin}
          />
        )}
        {tab === "tickets" && (
          <Tickets
            tickets={tickets}
            collectibles={collectibles}
            profile={profile}
          />
        )}
        {tab === "map" && (
          <MapTab
            events={events}
            profile={profile}
            friends={friends}
            selectedId={mapEventId}
            onSelect={setMapEventId}
            onOpenEvent={(id) => setSelectedEventId(id)}
          />
        )}
        {tab === "friends" && (
          <FriendsTab
            profile={profile}
            friends={friends}
            events={events}
            tickets={tickets}
            onEditProfile={promptJoin}
            onOpenEvent={(id) => setSelectedEventId(id)}
          />
        )}
        {tab === "tari" && <TariTab />}
        {tab === "organiser" && (
          <OrganiserTab events={events} profile={profile} />
        )}
        <PoweredByTari className="mt-auto pt-6" />
      </main>

      {/* Bottom nav */}
      <nav
        className="fixed right-0 bottom-0 left-0 border-t border-[var(--border)] bg-[var(--surface)] pb-safe"
        aria-label="Doorlist sections"
      >
        <div className="mx-auto grid max-w-2xl grid-cols-6 px-1 sm:px-0 md:max-w-3xl">
          {(
            [
              ["discover", "Discover", "◎"],
              ["tickets", "Tickets", "▣"],
              ["map", "Map", "◆"],
              ["friends", "Friends", "♥"],
              ["tari", "Live", "⬢"],
              ["organiser", "Organiser", "⚙"],
            ] as const
          ).map(([key, label, glyph]) => (
            <button
              key={key}
              type="button"
              aria-label={`${label} tab`}
              aria-current={tab === key ? "page" : undefined}
              onClick={() => setTab(key)}
              className="dl-press relative flex min-w-0 flex-col items-center gap-0.5 px-0.5 py-2"
              style={{
                color: tab === key ? "var(--accent-text)" : "var(--dim)",
              }}
            >
              <span
                aria-hidden="true"
                className="dl-nav-dot absolute top-0 h-1 w-6 rounded-full"
                style={{
                  background: "var(--accent)",
                  opacity: tab === key ? 1 : 0,
                  transform: tab === key ? "scaleX(1)" : "scaleX(0.3)",
                }}
              />
              <span className="text-base leading-none min-[420px]:text-lg">{glyph}</span>
              <span className="max-w-full truncate text-[10px] font-semibold min-[420px]:text-[11px]">{label}</span>
            </button>
          ))}
        </div>
      </nav>

      <SoonCorner aboveNav />

      {selectedEvent && (
        <EventDetail
          ev={selectedEvent}
          profile={profile}
          friends={friends}
          onClose={() => setSelectedEventId(null)}
          onMap={openEventOnMap}
          needsProfile={promptJoin}
          onGuide={openGuide}
        />
      )}
      {showCreate && (
        <CreateEvent
          profile={profile}
          onClose={() => setShowCreate(false)}
          onCreated={(id) => {
            setShowCreate(false);
            setSelectedEventId(id);
          }}
        />
      )}
      {showProfile && (
        <ProfileSheet
          profile={profile}
          onClose={() => setShowProfile(false)}
          onGuide={openGuide}
        />
      )}
      {showGuide && <WalletGuideSheet onClose={() => setShowGuide(false)} />}
    </div>
  );
}

/* ---------------- Welcome, join and sign in ----------------
   Built for people who have never touched crypto. The app opens on this
   gate: nobody sees the app until they join or sign in. Joining asks for
   three small things. The Tari wallet lives behind one clearly optional
   door at the bottom, in plain words, and a missing wallet is treated as
   normal, never as an error. */

function friendlyAuthError(raw: string): string {
  if (raw.includes("No account with that handle")) {
    return "We could not find that user tag. Check the spelling, or join with Email instead. It takes about ten seconds.";
  }
  if (raw.includes("already taken")) {
    return "That user tag is taken already. Try adding a word or a number you like.";
  }
  if (raw.includes("already has an account")) {
    return "That email already has an account. Try Login with your user tag and PIN instead.";
  }
  if (raw.includes("No Doorlist account is linked")) {
    return "That wallet is not linked to a Doorlist account yet. Join first, then link your wallet later in your profile if you want to. No wallet is needed.";
  }
  if (raw.includes("That wallet already has a Doorlist account")) {
    return "That wallet already has a Doorlist account. Use Connect wallet to sign straight in with it.";
  }
  return raw;
}

function slugFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
}

/** The photo picker behind every Upload avatar. The member picks a
    photo from their phone or computer, sees it straight away as a
    preview, and only the Save or Create tap that follows sends it.
    Picking a new photo replaces the preview at once. */
function UploadPhotoField({
  previewUrl,
  savedUrl,
  onPhoto,
}: {
  previewUrl: string;
  savedUrl: string;
  onPhoto: (photo: { dataBase64: string; mimeType: string; previewUrl: string }) => void;
}) {
  const [note, setNote] = useState("");
  const shown = previewUrl || savedUrl;
  return (
    <div className="mt-2 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className="flex items-center gap-3">
        {shown ? (
          <img
            src={shown}
            alt="Preview of the photo you picked for your avatar"
            className="h-14 w-14 shrink-0 rounded-full object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full"
            style={{ background: "var(--surface-2)", color: "var(--dim)" }}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">Your photo</p>
          <p className="text-xs leading-relaxed text-[var(--dim)]">
            {shown
              ? "This is how it will look. Save when you are happy with it, or pick another photo."
              : "Pick a photo from your phone or computer. You will see it here before anything saves."}
          </p>
        </div>
      </div>
      <label className="dl-press mt-3 flex w-full cursor-pointer items-center justify-center rounded-full py-2.5 text-sm font-bold" style={{ background: "var(--plum)", color: "#f6f1e7" }}>
        {shown ? "Pick another photo" : "Choose a photo"}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label="Choose a photo for your avatar"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setNote("Reading your photo…");
            readAvatarPhoto(file)
              .then((photo) => {
                setNote("");
                onPhoto(photo);
              })
              .catch(() => setNote("That photo would not open. Pick a JPG, PNG or WebP photo and try again."));
          }}
        />
      </label>
      {note && (
        <p className="mt-2 text-xs leading-relaxed" role="status">
          {note}
        </p>
      )}
      <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
        Once your photo is saved, a mini Soon stands beside your profile picture everywhere it shows.
      </p>
    </div>
  );
}

function AccountPanel({
  onDone,
  onGuide,
  startView = "choose",
}: {
  onDone?: () => void;
  onGuide?: () => void;
  startView?: "choose" | "join" | "signin";
}) {
  const queryClient = useQueryClient();
  const [view, setView] = useState<
    "choose" | "join" | "verify" | "setup" | "signin" | "walletjoin"
  >(startView);
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [handleTouched, setHandleTouched] = useState(false);
  const [email, setEmail] = useState("");
  const [avatarStyle, setAvatarStyle] = useState<AvatarStyle>("m-classic");
  const [avatarGender, setAvatarGender] = useState<AvatarGender>("male");
  const pickAvatarGender = (g: AvatarGender) => {
    setAvatarGender(g);
    if (avatarStyle !== "upload" && avatarGenderOf(avatarStyle) !== g) {
      setAvatarStyle(AVATAR_LOOKS[g][0]?.key ?? "m-classic");
    }
  };
  const [avatarHue, setAvatarHue] = useState(265);
  const [uploadPhoto, setUploadPhoto] = useState<{
    dataBase64: string;
    mimeType: string;
    previewUrl: string;
  } | null>(null);
  const [code, setCode] = useState("");
  const [pin, setPin] = useState("");
  const [codeMsg, setCodeMsg] = useState("");
  const [walletBusy, setWalletBusy] = useState(false);
  const [walletNote, setWalletNote] = useState("");
  const [noWallet, setNoWallet] = useState(false);
  // A wallet the member has already connected on the join screen,
  // kept while they finish the nickname, tag and PIN, so finishing
  // the join never has to open Sapient a second time. It carries the
  // ownership proof with it: the proof is single-use and bound to
  // the challenge, so a pending wallet without its proof cannot
  // finish the join.
  const [pendingWallet, setPendingWallet] = useState<ProvenWalletConn | null>(null);
  const [formMsg, setFormMsg] = useState("");

  const refreshProfile = () =>
    queryClient.invalidateQueries({ queryKey: ["profile"] });

  const requestCode = useMutation({
    mutationFn: async () => await api.requestEmailCode({ email: email.trim() }),
    onSuccess: () => {
      setCode("");
      setCodeMsg("");
      setFormMsg("");
      setView("verify");
    },
    onError: (e) => setFormMsg(friendlyAuthError(e.message)),
  });
  const verifyCode = useMutation({
    mutationFn: async () =>
      await api.verifyEmailCode({ email: email.trim(), code: code.trim() }),
    onSuccess: () => {
      setCodeMsg("");
      setFormMsg("");
      setView("setup");
    },
    onError: (e) => setCodeMsg(e.message),
  });
  const signUp = useMutation({
    mutationFn: async () =>
      await api.signUp({
        displayName: displayName.trim(),
        handle: handle.trim(),
        email: email.trim(),
        pin: pin.trim(),
        avatarStyle,
        avatarGender,
        avatarHue,
        walletAddress: "",
        deviceLabel: "This phone",
        avatarImageDataBase64: uploadPhoto?.dataBase64 ?? "",
        avatarImageMimeType: uploadPhoto?.mimeType ?? "",
      }),
    onSuccess: (data) => {
      if (data.sessionToken) setSessionToken(data.sessionToken);
      refreshProfile();
      onDone?.();
    },
    onError: (e) => setFormMsg(friendlyAuthError(e.message)),
  });
  const signIn = useMutation({
    mutationFn: async () =>
      await api.signInByHandle({ handle: handle.trim(), pin: pin.trim(), deviceLabel: "This phone" }),
    onSuccess: (data) => {
      if (data.sessionToken) setSessionToken(data.sessionToken);
      refreshProfile();
      onDone?.();
    },
    onError: (e) => setFormMsg(friendlyAuthError(e.message)),
  });
  const walletSignIn = useMutation({
    mutationFn: async (w: ProvenWalletConn) =>
      await api.signInWithWallet({
        walletAddress: w.walletAddress,
        deviceLabel: "This phone",
        challenge: w.challenge,
        publicNonce: w.publicNonce,
        signature: w.signature,
      }),
    onSuccess: (data) => {
      if (data.sessionToken) setSessionToken(data.sessionToken);
      refreshProfile();
      onDone?.();
    },
    onError: (e) => setWalletNote(friendlyAuthError(e.message)),
  });
  const walletSignUp = useMutation({
    mutationFn: async (w: ProvenWalletConn) =>
      await api.signUpWithWallet({
        displayName: displayName.trim(),
        handle: handle.trim(),
        pin: pin.trim(),
        walletAddress: w.walletAddress,
        network: w.network,
        deviceLabel: "This phone",
        avatarStyle,
        avatarGender,
        avatarHue,
        avatarImageDataBase64: uploadPhoto?.dataBase64 ?? "",
        avatarImageMimeType: uploadPhoto?.mimeType ?? "",
        challenge: w.challenge,
        publicNonce: w.publicNonce,
        signature: w.signature,
      }),
    onSuccess: (data) => {
      if (data.sessionToken) setSessionToken(data.sessionToken);
      refreshProfile();
      onDone?.();
    },
    onError: (e) => setWalletNote(friendlyAuthError(e.message)),
  });

  const walletFormProblem = (): string => {
    if (!displayName.trim()) {
      return "Add your nickname first. A first name or a made up name is fine.";
    }
    if (!handle.trim()) {
      return "Pick a user tag first. We suggested one from your nickname, or type your own.";
    }
    if (!/^\d{4,6}$/.test(pin.trim())) {
      return "Choose a sign in PIN of 4 to 6 digits first. It is a second way back into your account.";
    }
    if (avatarStyle === "upload" && !uploadPhoto) {
      return "Pick your photo first. Tap Choose a photo in the avatar section, check the preview, then finish joining.";
    }
    return "";
  };

  /** The Connect wallet tap on the join screen. It connects FIRST:
      Sapient (or its pairing screen) opens on the tap itself, whether
      or not the nickname, tag and PIN above are filled in yet. The
      old flow validated the form before ever calling the wallet, so
      a tap on an unfinished form never reached Sapient at all and
      read as a dead button. Now, when the form is already complete
      the same tap finishes the join; when it is not, the connection
      is kept as pendingWallet and the button becomes Create your
      account, which completes the join from the stored connection
      without opening Sapient again. */
  const joinWithWallet = async () => {
    if (pendingWallet) {
      const problem = walletFormProblem();
      if (problem) {
        setWalletNote(problem);
        return;
      }
      setWalletNote("");
      walletSignUp.mutate(pendingWallet);
      return;
    }
    setWalletNote("");
    setNoWallet(false);
    setWalletBusy(true);
    try {
      const w = await connectSapientWalletProven();
      setPendingWallet(w);
      if (!walletFormProblem()) {
        walletSignUp.mutate(w);
      } else {
        setWalletNote(
          "Your wallet is connected and proven. Now add your nickname, your user tag and a PIN above, then tap Create your account to finish joining. You will not be asked to open Sapient again.",
        );
      }
    } catch (e) {
      const raw = e instanceof Error ? e.message : "";
      if (raw.includes("No Tari wallet found")) {
        setNoWallet(true);
      } else {
        setWalletNote(walletErrorText(e, "connect"));
      }
    } finally {
      setWalletBusy(false);
    }
  };

  const connectWallet = async () => {
    setWalletNote("");
    setNoWallet(false);
    setWalletBusy(true);
    try {
      const w = await connectSapientWalletProven();
      walletSignIn.mutate(w);
    } catch (e) {
      const raw = e instanceof Error ? e.message : "";
      if (raw.includes("No Tari wallet found")) {
        setNoWallet(true);
      } else {
        setWalletNote(walletErrorText(e, "connect"));
      }
    } finally {
      setWalletBusy(false);
    }
  };

  const inputCls =
    "w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm";
  const labelCls = "mb-1 block text-xs font-bold text-[var(--dim)]";
  const helpCls = "mt-1 text-xs leading-relaxed text-[var(--dim)]";

  const walletBlock = (
    <details className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <summary className="cursor-pointer text-sm font-bold">
        I already have a Tari wallet
      </summary>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
        This corner is only for people who already use Tari. Everyone else can
        skip it completely. Your tickets work in exactly the same way either
        way. The one perk of a linked wallet: tickets you pay for with it are
        25% off, every time.
      </p>
      <button
        type="button"
        aria-label="Connect wallet"
        disabled={walletBusy || walletSignIn.isPending}
        onClick={connectWallet}
        className="dl-press mt-3 w-full rounded-full py-3 text-base font-bold"
        style={{ background: "var(--plum)", color: "#f6f1e7" }}
      >
        {walletBusy
          ? "Opening your wallet…"
          : walletSignIn.isPending
            ? "Signing you in…"
            : "Connect wallet"}
      </button>
      {noWallet && (
        <div
          className="mt-3 rounded-2xl bg-[var(--surface-2)] px-3 py-3 text-sm leading-relaxed"
          role="status"
        >
          <p className="font-bold">No wallet here, and that is completely fine.</p>
          <p className="mt-1">
            Most people use Doorlist with no wallet at all. Join with
            your email, and add a wallet later only if you ever want one.
            If you do want one, Sapient is the Tari wallet and it is free.
          </p>
          <span className="mt-2 flex flex-wrap gap-2">
            <a
              href="https://sapient.tari.mw/"
              target="_blank"
              rel="noopener"
              className="inline-block rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold"
            >
              Get Sapient (optional)
            </a>
            {onGuide && (
              <button
                type="button"
                aria-label="Read the guide to getting a Tari wallet"
                onClick={onGuide}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold"
              >
                How to get a wallet, step by step
              </button>
            )}
          </span>
        </div>
      )}
      {walletNote && (
        <p
          className="mt-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-relaxed"
          role="status"
        >
          {walletNote}
        </p>
      )}
    </details>
  );

  const avatarPicker = (
    <>
      <div>
        <span className={labelCls}>Avatar</span>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Choose a male or female avatar">
          {AVATAR_GENDERS.map((g) => (
            <button
              key={g.key}
              type="button"
              aria-label={`Use a ${g.label} avatar`}
              aria-pressed={avatarGender === g.key}
              onClick={() => pickAvatarGender(g.key)}
              className="dl-press rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold"
              style={{
                outline: avatarGender === g.key ? "3px solid var(--accent)" : "none",
              }}
            >
              {g.label}
            </button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {AVATAR_LOOKS[avatarGender].map((look) => (
            <button
              key={look.key}
              type="button"
              aria-label={`Use the ${look.label} avatar style`}
              aria-pressed={avatarStyle === look.key}
              onClick={() => setAvatarStyle(look.key)}
              className="flex flex-col items-center gap-1 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3"
              style={{
                outline: avatarStyle === look.key ? "3px solid var(--accent)" : "none",
              }}
            >
              <Avatar name={displayName || "You"} style={look.key} hue={avatarHue} size={44} previewUrl={look.key === "upload" ? (uploadPhoto?.previewUrl ?? "") : ""} />
              <span className="text-xs font-bold">{look.label}</span>
            </button>
          ))}
        </div>
        {avatarStyle === "upload" && (
          <UploadPhotoField
            previewUrl={uploadPhoto?.previewUrl ?? ""}
            savedUrl=""
            onPhoto={setUploadPhoto}
          />
        )}
      </div>
      {avatarStyle !== "upload" && (
      <div>
        <label className={labelCls} htmlFor="gate-avatar-hue">
          Your colour
        </label>
        <input
          id="gate-avatar-hue"
          type="range"
          min={0}
          max={360}
          value={avatarHue}
          onChange={(e) => setAvatarHue(Number(e.target.value))}
          className="w-full"
          aria-label="Your avatar colour"
        />
      </div>
      )}
    </>
  );

  if (view === "choose") {
    return (
      <div className="space-y-4">
        <button
          type="button"
          aria-label="Join Doorlist with your email"
          onClick={() => {
            setView("join");
            setFormMsg("");
          }}
          className="dl-press dl-glass-btn dl-glass-plum relative flex w-full items-center justify-center gap-2 rounded-full py-4 text-base font-bold"
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <path d="m22 7-10 6L2 7" />
          </svg>
          Join with Email
        </button>
        <div className="flex items-center gap-3" aria-hidden="true">
          <span className="h-px flex-1 bg-[var(--border)]" />
          <span className="text-xs font-bold text-[var(--dim)]">or</span>
          <span className="h-px flex-1 bg-[var(--border)]" />
        </div>
        <div className="relative">
          <button
            type="button"
            aria-label="Join Doorlist with a Tari wallet"
            onClick={() => {
              setView("walletjoin");
              setWalletNote("");
              setNoWallet(false);
            }}
            className="dl-press dl-glass-btn dl-glass-clear relative flex w-full items-center justify-center gap-2 rounded-full py-4 text-base font-bold"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
              <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
              <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
            </svg>
            Join with Tari wallet
          </button>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-2.5 right-6 rounded-full px-2 py-0.5 text-xs font-bold shadow-md"
            style={{ background: "var(--lime-bright)", color: "#14101f" }}
          >
            25% off tickets
          </span>
        </div>
        <div className="flex items-center justify-center pt-1 text-sm">
          <button
            type="button"
            aria-label="Login"
            onClick={() => {
              setView("signin");
              setFormMsg("");
            }}
            className="font-bold underline"
            style={{ color: "var(--text)" }}
          >
            Login
          </button>
        </div>
      </div>
    );
  }

  if (view === "signin") {
    return (
      <div className="space-y-4">
        <button
          type="button"
          aria-label="Back to all the ways in"
          onClick={() => {
            setView("choose");
            setFormMsg("");
          }}
          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-semibold"
        >
          ← All the ways in
        </button>
        <div>
          <h2 className="font-display text-2xl font-bold">Login</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">
            Type your user tag and the sign in PIN you chose when you joined.
            Both together are the proof the account is yours.
          </p>
        </div>
        <div>
          <label className={labelCls} htmlFor="gate-signin-handle">
            Your user tag
          </label>
          <div className="relative">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm font-bold text-[var(--dim)]"
            >
              @
            </span>
            <input
              id="gate-signin-handle"
              {...FIELDS.signInByHandle.handle}
              value={handle}
              onChange={(e) => setHandle(e.target.value.replace(/^@/, ""))}
              placeholder="raven_nights"
              autoComplete="username"
              className={`${inputCls} pl-7`}
            />
          </div>
          <p className={helpCls}>
            The tag from when you joined, like @raven_nights. It is not your
            email.
          </p>
        </div>
        <div>
          <label className={labelCls} htmlFor="gate-signin-pin">
            Your sign in PIN
          </label>
          <input
            id="gate-signin-pin"
            {...FIELDS.signInByHandle.pin}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="4 to 6 digits"
            inputMode="numeric"
            autoComplete="current-password"
            className={inputCls}
          />
          <p className={helpCls}>
            The PIN you picked when you joined. Joined with a Tari wallet?
            You can sign in with the wallet below instead.
          </p>
        </div>
        <button
          type="button"
          aria-label="Sign in with your user tag and PIN"
          disabled={signIn.isPending}
          onClick={() => {
            if (!handle.trim()) {
              setFormMsg("Type your user tag first. It is the @tag you joined with.");
              return;
            }
            if (!/^\d{4,6}$/.test(pin.trim())) {
              setFormMsg("Type your sign in PIN, the 4 to 6 digits you chose when you joined.");
              return;
            }
            setFormMsg("");
            signIn.mutate();
          }}
          className="dl-press w-full rounded-full py-3 text-base font-bold"
          style={{ background: "var(--accent)", color: "#fff" }}
        >
          {signIn.isPending ? "Signing you in…" : "Sign in"}
        </button>
        {formMsg && (
          <p
            className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-relaxed"
            role="status"
          >
            {formMsg}
          </p>
        )}
        <p className="text-center text-sm text-[var(--dim)]">
          New here?{" "}
          <button
            type="button"
            aria-label="Join with Email instead"
            onClick={() => {
              setView("join");
              setFormMsg("");
            }}
            className="font-bold underline"
            style={{ color: "var(--text)" }}
          >
            Join with Email
          </button>
          .
        </p>
        {walletBlock}
      </div>
    );
  }

  if (view === "verify") {
    return (
      <div className="space-y-4">
        <button
          type="button"
          aria-label="Back to the join form"
          onClick={() => {
            setView("join");
            setCodeMsg("");
          }}
          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-semibold"
        >
          ← Back
        </button>
        <div>
          <h2 className="font-display text-2xl font-bold">Check your email</h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            We emailed a six digit code to <strong>{email}</strong>. Type it
            here to prove the email is really yours. The code expires in 10
            minutes and only works once.
          </p>
        </div>
        <div
          className="rounded-2xl bg-[var(--surface-2)] px-3 py-3 text-sm leading-relaxed"
          role="status"
        >
          <p className="font-bold">Your code is on its way</p>
        </div>
        <div>
          <label className={labelCls} htmlFor="gate-code">
            Six digit code
          </label>
          <input
            id="gate-code"
            {...FIELDS.verifyEmailCode.code}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="123456"
            inputMode="numeric"
            autoComplete="one-time-code"
            className={inputCls}
          />
        </div>
        <button
          type="button"
          aria-label="Verify the code and continue"
          disabled={verifyCode.isPending}
          onClick={() => {
            if (code.trim().length !== 6) {
              setCodeMsg("Type the six digit code from the email we sent you.");
              return;
            }
            setCodeMsg("");
            verifyCode.mutate();
          }}
          className="dl-press w-full rounded-full py-3 text-base font-bold"
          style={{ background: "var(--accent)", color: "#fff" }}
        >
          {verifyCode.isPending ? "Checking your code…" : "Verify and continue"}
        </button>
        {codeMsg && (
          <p
            className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-relaxed"
            role="status"
          >
            {codeMsg}
          </p>
        )}
        {formMsg && (
          <p
            className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-relaxed"
            role="status"
          >
            {formMsg}
          </p>
        )}
        <p className="text-center text-sm text-[var(--dim)]">
          Code expired or never arrived?{" "}
          <button
            type="button"
            aria-label="Send a new verification code"
            disabled={requestCode.isPending}
            onClick={() => {
              setCodeMsg("");
              requestCode.mutate();
            }}
            className="font-bold underline"
            style={{ color: "var(--text)" }}
          >
            Send a new code
          </button>
        </p>
      </div>
    );
  }

  if (view === "setup") {
    return (
      <div className="space-y-4">
        <div>
          <h2 className="font-display text-2xl font-bold">Create your avatar</h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            Email verified. This is how you will look across Doorlist. Pick a
            style and a colour, check your nickname and your user tag, and you
            are in. You can change all of it later in your profile.
          </p>
        </div>
        <div
          className="flex flex-col items-center rounded-3xl p-6"
          style={{ background: "var(--plum)" }}
        >
          <Avatar
            name={displayName || "You"}
            style={avatarStyle}
            hue={avatarHue}
            size={96}
            going
            previewUrl={uploadPhoto?.previewUrl ?? ""}
          />
          <p
            className="font-display mt-3 text-xl font-bold"
            style={{ color: "#f6f1e7" }}
          >
            {displayName || "Your nickname"}
          </p>
          <p className="text-sm" style={{ color: "var(--lav)" }}>
            @{handle || "your_tag"}
          </p>
        </div>
        <div>
          <label className={labelCls} htmlFor="gate-setup-name">
            Your nickname
          </label>
          <input
            id="gate-setup-name"
            {...FIELDS.signUp.displayName}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="e.g. Alex"
            autoComplete="name"
            className={inputCls}
          />
          <p className={helpCls}>
            The name on your tickets and the only name other people see.
          </p>
        </div>
        <div>
          <label className={labelCls} htmlFor="gate-setup-handle">
            Your user tag
          </label>
          <div className="relative">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm font-bold text-[var(--dim)]"
            >
              @
            </span>
            <input
              id="gate-setup-handle"
              {...FIELDS.signUp.handle}
              value={handle}
              onChange={(e) => {
                setHandle(e.target.value.replace(/^@/, ""));
                setHandleTouched(true);
              }}
              placeholder="alex_nights"
              autoComplete="username"
              className={`${inputCls} pl-7`}
            />
          </div>
          <p className={helpCls}>
            Your unique tag. Friends find you by it, and you log back in with
            it plus your PIN.
          </p>
        </div>
        {avatarPicker}
        <button
          type="button"
          aria-label="Create my Doorlist account"
          disabled={signUp.isPending}
          onClick={() => {
            if (!displayName.trim()) {
              setFormMsg("Add your nickname first. A first name or a made up name is fine.");
              return;
            }
            if (!handle.trim()) {
              setFormMsg("Pick a user tag first. It is how friends find you and how you log back in.");
              return;
            }
            if (avatarStyle === "upload" && !uploadPhoto) {
              setFormMsg("Pick your photo first. Tap Choose a photo above, check the preview, then create your account.");
              return;
            }
            setFormMsg("");
            signUp.mutate();
          }}
          className="dl-press w-full rounded-full py-3 text-base font-bold"
          style={{ background: "var(--accent)", color: "#fff" }}
        >
          {signUp.isPending ? "Creating your account…" : "Create my account"}
        </button>
        {formMsg && (
          <p
            className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-relaxed"
            role="status"
          >
            {formMsg}
          </p>
        )}
      </div>
    );
  }

  if (view === "walletjoin") {
    return (
      <div className="space-y-4">
        <button
          type="button"
          aria-label="Back to all the ways in"
          onClick={() => {
            setView("choose");
            setWalletNote("");
            setNoWallet(false);
          }}
          className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-semibold"
        >
          ← All the ways in
        </button>
        <div>
          <h2 className="font-display text-2xl font-bold">Join with Tari wallet</h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            No email needed. Your wallet address is your account key, and you
            pick a short PIN as a second way back in. From then on you can
            sign in with the wallet, pay with it, and
            every ticket you pay for with it is 25% off.
          </p>
        </div>
        <div>
          <label className={labelCls} htmlFor="gate-wallet-name">
            Your nickname
          </label>
          <input
            id="gate-wallet-name"
            {...FIELDS.signUpWithWallet.displayName}
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              if (!handleTouched) setHandle(slugFromName(e.target.value));
            }}
            placeholder="e.g. Alex"
            autoComplete="name"
            className={inputCls}
          />
          <p className={helpCls}>
            The name on your tickets and the only name other people see.
          </p>
        </div>
        <div>
          <label className={labelCls} htmlFor="gate-wallet-handle">
            Your user tag
          </label>
          <div className="relative">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm font-bold text-[var(--dim)]"
            >
              @
            </span>
            <input
              id="gate-wallet-handle"
              {...FIELDS.signUpWithWallet.handle}
              value={handle}
              onChange={(e) => {
                setHandle(e.target.value.replace(/^@/, ""));
                setHandleTouched(true);
              }}
              placeholder="alex_nights"
              autoComplete="username"
              className={`${inputCls} pl-7`}
            />
          </div>
          <p className={helpCls}>
            Your unique tag, filled in from your nickname so you can leave it
            exactly as it is. Friends find you by it, and it is how you log
            back in.
          </p>
        </div>
        <div>
          <label className={labelCls} htmlFor="gate-wallet-pin">
            Choose a sign in PIN
          </label>
          <input
            id="gate-wallet-pin"
            {...FIELDS.signUpWithWallet.pin}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="4 to 6 digits"
            inputMode="numeric"
            autoComplete="new-password"
            className={inputCls}
          />
          <p className={helpCls}>
            A second way back in: your user tag plus this PIN also logs you
            in, and only its scrambled form is ever stored.
          </p>
        </div>
        <div
          className="flex items-center gap-3 rounded-3xl p-4"
          style={{ background: "var(--plum)" }}
        >
          <Avatar
            name={displayName || "You"}
            style={avatarStyle}
            hue={avatarHue}
            size={56}
            going
            previewUrl={uploadPhoto?.previewUrl ?? ""}
          />
          <div className="min-w-0">
            <p
              className="font-display truncate text-base font-bold"
              style={{ color: "#f6f1e7" }}
            >
              {displayName || "Your nickname"}
            </p>
            <p className="truncate text-sm" style={{ color: "var(--lav)" }}>
              @{handle || "your_tag"} · your avatar
            </p>
          </div>
        </div>
        {avatarPicker}
        {pendingWallet && (
          <div
            className="rounded-2xl bg-[var(--surface-2)] px-3 py-3 text-sm leading-relaxed"
            role="status"
          >
            <p className="font-bold">Wallet connected</p>
            <p className="mt-1 break-all">
              {pendingWallet.walletAddress}
              {pendingWallet.network ? ` · ${pendingWallet.network}` : ""}
            </p>
            <button
              type="button"
              aria-label="Connect a different wallet instead"
              onClick={() => {
                setPendingWallet(null);
                setWalletNote("");
              }}
              className="mt-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold"
            >
              Use a different wallet
            </button>
          </div>
        )}
        <button
          type="button"
          aria-label={pendingWallet ? "Create your account" : "Connect wallet"}
          disabled={walletBusy || walletSignUp.isPending}
          onClick={() => void joinWithWallet()}
          className="dl-press w-full rounded-full py-3 text-base font-bold"
          style={{ background: "var(--plum)", color: "#f6f1e7" }}
        >
          {walletBusy
            ? "Opening your wallet…"
            : walletSignUp.isPending
              ? "Creating your account…"
              : pendingWallet
                ? "Create your account"
                : "Connect wallet"}
        </button>
        {noWallet && (
          <div
            className="rounded-2xl bg-[var(--surface-2)] px-3 py-3 text-sm leading-relaxed"
            role="status"
          >
            <p className="font-bold">No wallet in this browser yet.</p>
            <p className="mt-1">
              That is the only thing missing. Sapient is the free Tari wallet
              and it takes a couple of minutes to set up. Or skip all of this
              and join with email instead. You can link a wallet later.
            </p>
            <span className="mt-2 flex flex-wrap gap-2">
              <a
                href="https://sapient.tari.mw/"
                target="_blank"
                rel="noopener"
                className="inline-block rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold"
              >
                Get Sapient (free)
              </a>
              {onGuide && (
                <button
                  type="button"
                  aria-label="Read the step by step wallet guide"
                  onClick={onGuide}
                  className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold"
                >
                  Step by step guide
                </button>
              )}
              <button
                type="button"
                aria-label="Join with email instead"
                onClick={() => {
                  setView("join");
                  setFormMsg("");
                }}
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold"
              >
                Join with email instead
              </button>
            </span>
          </div>
        )}
        {walletNote && (
          <p
            className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-relaxed"
            role="status"
          >
            {walletNote}
          </p>
        )}
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-center text-xs leading-relaxed text-[var(--dim)]">
          Doorlist never sees your seed phrase or your keys. Connecting only
          shares your wallet address, and every payment still asks for your
          approval inside the wallet.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <button
        type="button"
        aria-label="Back to all the ways in"
        onClick={() => {
          setView("choose");
          setFormMsg("");
        }}
        className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-semibold"
      >
        ← All the ways in
      </button>
      <div>
        <h2 className="font-display text-2xl font-bold">Join with Email</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          A few small things and a sign in PIN, then we email a six digit
          code to check the address is yours, then you create your avatar. Rather use crypto?{" "}
          <button
            type="button"
            aria-label="Join with a Tari wallet instead"
            onClick={() => {
              setView("walletjoin");
              setWalletNote("");
              setNoWallet(false);
            }}
            className="font-bold underline"
            style={{ color: "var(--text)" }}
          >
            Join with a Tari wallet
          </button>{" "}
          and skip the email entirely.
        </p>
      </div>
      <div>
        <label className={labelCls} htmlFor="gate-name">
          Your nickname
        </label>
        <input
          id="gate-name"
          {...FIELDS.signUp.displayName}
          value={displayName}
          onChange={(e) => {
            setDisplayName(e.target.value);
            if (!handleTouched) setHandle(slugFromName(e.target.value));
          }}
          placeholder="e.g. Alex"
          autoComplete="name"
          className={inputCls}
        />
        <p className={helpCls}>
          A first name or a made up name is perfect. It is the name on your
          tickets and the only name other people see.
        </p>
      </div>
      <div>
        <label className={labelCls} htmlFor="gate-handle">
          Your user tag
        </label>
        <div className="relative">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm font-bold text-[var(--dim)]"
          >
            @
          </span>
          <input
            id="gate-handle"
            {...FIELDS.signUp.handle}
            value={handle}
            onChange={(e) => {
              setHandle(e.target.value.replace(/^@/, ""));
              setHandleTouched(true);
            }}
            placeholder="alex_nights"
            autoComplete="username"
            className={`${inputCls} pl-7`}
          />
        </div>
        <p className={helpCls}>
          Your unique tag, filled in from your nickname so you can leave it
          exactly as it is. Friends find you by it, and it is how you log
          back in.
        </p>
      </div>
      <div>
        <label className={labelCls} htmlFor="gate-email">
          Your email
        </label>
        <input
          id="gate-email"
          {...FIELDS.requestEmailCode.email}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          autoComplete="email"
          className={inputCls}
        />
        <p className={helpCls}>
          We send a six digit code here to check the address is really yours.
          No spam, and we never sell your details.
        </p>
      </div>
      <div>
        <label className={labelCls} htmlFor="gate-pin">
          Choose a sign in PIN
        </label>
        <input
          id="gate-pin"
          {...FIELDS.signUp.pin}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder="4 to 6 digits"
          inputMode="numeric"
          autoComplete="new-password"
          className={inputCls}
        />
        <p className={helpCls}>
          This is the proof the account is yours. Logging back in takes your
          user tag plus this PIN, so a tag on its own is never enough. Pick
          digits only you would know.
        </p>
      </div>
      <button
        type="button"
        aria-label="Send my email verification code"
        disabled={requestCode.isPending}
        onClick={() => {
          if (!displayName.trim()) {
            setFormMsg("Add your nickname. A first name or a made up name is fine.");
            return;
          }
          if (!handle.trim()) {
            setFormMsg("Pick a user tag. We suggested one from your nickname, or type your own.");
            return;
          }
          if (!email.trim()) {
            setFormMsg("Add your email so we can send your code and your tickets stay yours.");
            return;
          }
          if (!email.includes("@") || !email.includes(".")) {
            setFormMsg("That email looks a little off. Check it and try again.");
            return;
          }
          if (!/^\d{4,6}$/.test(pin.trim())) {
            setFormMsg("Choose a sign in PIN of 4 to 6 digits. You will type it with your user tag to log back in.");
            return;
          }
          setFormMsg("");
          requestCode.mutate();
        }}
        className="dl-press w-full rounded-full py-3 text-base font-bold"
        style={{ background: "var(--accent)", color: "#fff" }}
      >
        {requestCode.isPending ? "Sending your code…" : "Send my verification code"}
      </button>
      {formMsg && (
        <p
          className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-relaxed"
          role="status"
        >
          {formMsg}
        </p>
      )}
      <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-center text-xs leading-relaxed text-[var(--dim)]">
        No wallet needed. No card needed. Nothing to install. If you ever
        want a Tari wallet you can add one later in your profile, and tickets
        paid with it are 25% off.{" "}
        {onGuide && (
          <button
            type="button"
            aria-label="Read how to get a Tari wallet"
            onClick={onGuide}
            className="font-bold underline"
            style={{ color: "var(--text)" }}
          >
            How to get a wallet
          </button>
        )}
      </p>
    </div>
  );
}

function PoweredByTari({ className = "" }: { className?: string }) {
  return (
    <a
      href="https://x.com/tari"
      target="_blank"
      rel="noreferrer"
      aria-label="Powered by Tari — Tari on X"
      className={`flex items-center justify-center gap-1.5 text-xs font-semibold text-[var(--dim)] ${className}`}
    >
      <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 2 L22 9 L12 22 L2 9 Z" fill="var(--lime)" />
        <path
          d="M2 9 H22"
          stroke="rgba(20, 15, 34, 0.35)"
          strokeWidth="1.4"
        />
      </svg>
      Powered by Tari
    </a>
  );
}

function WelcomeGate({ onGuide }: { onGuide: () => void }) {
  return (
    <div className="dl-view dl-gate-clear mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pt-safe">
      <div className="flex flex-col items-center pt-10 text-center">
        <AnimatedLogo size={128} />
        <h1 className="mt-5" aria-label="Doorlist">
          <Wordmark size={58} />
        </h1>
        <p className="font-display mt-3 text-center text-[17px] leading-snug font-semibold tracking-tight text-[var(--text)]">
          Find it. Book it. Walk in.
        </p>
      </div>

      <div className="mt-8">
        <AccountPanel onGuide={onGuide} />
      </div>

      <PoweredByTari className="dl-gate-powered mt-auto pt-10" />

      <button
        type="button"
        aria-label="Open the Tari wallet guide"
        title="Tari wallet guide"
        onClick={onGuide}
        className="dl-press dl-glass-btn dl-glass-clear fixed right-4 bottom-[calc(env(safe-area-inset-bottom,0px)+1.5rem)] z-40 flex h-14 w-14 items-center justify-center rounded-full"
      >
        <svg
          width="26"
          height="26"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
          <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
          <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
        </svg>
      </button>
    </div>
  );
}

/* ---------------- Tari wallet guide and FAQ ----------------
   Written for someone who has never touched crypto: Sapient is a free
   self custody wallet for Tari, with a 24 word seed phrase; the same
   wallet connection works in Tari Universe and in Sapient for Android
   over WalletConnect. */

const WALLET_STEPS: [string, string][] = [
  [
    "Install Sapient, the Tari wallet",
    "On a computer, open sapient.tari.mw and install the free Sapient extension for Chrome. On a phone, install Sapient for Android, or open Doorlist inside Tari Universe, which has a wallet built in. Never install a wallet from a random link in a message.",
  ],
  [
    "Create your wallet and save your 24 words",
    "Sapient will show you a 24 word seed phrase. Write those words on paper and keep them somewhere safe and private. They are the only way back into your wallet if you lose the device. Doorlist never sees them, and nobody from Tari or Doorlist will ever ask for them. Anyone who does is trying to rob you.",
  ],
  [
    "Check you are on Mainnet",
    "In Sapient settings you can switch networks. Pick Mainnet for real events and real TARI. The other networks, like Esmeralda, are practice networks where the coins are not real.",
  ],
  [
    "Come back here and connect",
    "Tap Join with Tari wallet, or open your profile and tap Connect wallet. Doorlist is a web app, so Sapient answers from where it lives: the extension opens in this browser, on a phone Sapient itself opens for your approval, and on a computer a code appears for Sapient on a phone to scan. Approving only shares your wallet address and signs a proof that the wallet is yours. It moves no money.",
  ],
  [
    "Buy tickets at the wallet price",
    "With your wallet linked, every ticket shows its wallet price, 25% under the normal price. When you buy, Sapient asks you to approve that one payment. Nothing is ever charged without that approval.",
  ],
];

const WALLET_FAQ: [string, string][] = [
  [
    "Do I need a wallet to use Doorlist?",
    "No. Join with your email and everything works: browsing, buying, claim links from friends, split buys, chats and door entry. The wallet is one optional extra, never a requirement.",
  ],
  [
    "What exactly do I get for having one?",
    "Three things. Tickets you pay for with your linked wallet cost 25% less. You can sign in with the wallet instead of your nickname. And your payment is recorded on the Tari network itself, with a transaction id on your ticket.",
  ],
  [
    "What is Sapient?",
    "Sapient is a free, self custody wallet for Tari, live on the main network. Self custody means the wallet and its keys live on your device, not on a company server. There is no Sapient account to sign up for and no fees to have one.",
  ],
  [
    "Is connecting my wallet safe?",
    "Connecting only shares your wallet address, like showing someone your account number so they know it is you. It cannot move your money. Every payment opens its own approval inside Sapient, and you can refuse any of them. The thing to protect is your 24 word seed phrase: keep it offline and never type it into any website, including this one. Doorlist has no field for it and never will.",
  ],
  [
    "I joined with email. Can I add a wallet later?",
    "Yes, and that is what most people do. Open your profile, tap Connect wallet, approve in Sapient, and the 25% wallet price applies to your account from then on. Your tickets and friends stay exactly as they are.",
  ],
  [
    "How do I get TARI into my wallet?",
    "TARI comes from the Tari network itself: people receive it from mining with Tari Universe, from exchanges, or from friends sending it to their wallet address. Doorlist does not sell TARI. If a ticket matters and your wallet is empty, just buy it the normal way. The discount is a bonus, not a gate.",
  ],
  [
    "I am on my phone. Does this still work?",
    "Yes. Sapient for Android connects over WalletConnect: tap Connect and Sapient opens on the phone for your approval, then Doorlist and Sapient talk over that pairing. Tari Universe has the same wallet connection inside it. The steps above are the same: install, save your 24 words, connect, approve.",
  ],
  [
    "Doorlist is a web page. How can it talk to my wallet at all?",
    "Through the Tari connector, a small bridge from Tari that Doorlist loads with the page. A web page cannot see inside other apps or extensions by itself, and Doorlist never tries. The bridge carries requests to Sapient and brings back only what Sapient agrees to share: your wallet address when you connect, and a yes or a no when you approve a payment. Your keys and your 24 words never cross it.",
  ],
  [
    "How do I disconnect my wallet?",
    "Open your profile and tap Disconnect wallet. Doorlist forgets the address, the wallet price stops applying, and Sapient is told to forget this page too. Your account, tickets and friends stay exactly as they are, and you can connect again whenever you like.",
  ],
  [
    "What if I lose my wallet or my phone?",
    "Your 24 words restore your wallet on a new device. Without them, nobody can recover it, not Sapient, not Tari, not Doorlist. That is why step 2 says paper, somewhere safe. Your Doorlist account is separate: you can sign back in with your nickname and link a new wallet in your profile.",
  ],
];

function WalletGuideSheet({ onClose }: { onClose: () => void }) {
  return (
    <div className="dl-sheet fixed inset-0 z-50 overflow-y-auto bg-[var(--bg)]">
      <div className="mx-auto max-w-md px-5 pt-safe pb-16">
        <div className="flex items-center justify-between">
          <h2 className="font-display mt-3 text-2xl font-bold">
            Getting a Tari wallet
          </h2>
          <button
            type="button"
            aria-label="Close the wallet guide"
            onClick={onClose}
            className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-semibold"
          >
            Close
          </button>
        </div>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          A wallet is how people on Tari hold their coins and prove an
          account is theirs. On Doorlist it is optional. With one linked,
          tickets you pay for with it cost 25% less and you can sign in with
          it. Without one, everything else works exactly the same.
        </p>

        <div
          className="mt-4 dl-zoom rounded-3xl p-4"
          style={{ background: "var(--plum)", color: "#f6f1e7" }}
        >
          <p className="font-display text-base font-bold">
            The wallet price, in plain numbers
          </p>
          <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--lav)" }}>
            A 100 TARI ticket costs 75 TARI when you pay with a linked Tari
            wallet. A 40 TARI ticket costs 30. The discount is worked out by
            Doorlist at the moment you buy, and your ticket shows what you
            paid and what you saved.
          </p>
        </div>

        <SectionTitle>Step by step</SectionTitle>
        <ol className="space-y-3">
          {WALLET_STEPS.map(([title, body], i) => (
            <li
              key={title}
              className="flex items-start gap-3 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
            >
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                style={{ background: "var(--lime-bright)", color: "#14101f" }}
              >
                {i + 1}
              </span>
              <span>
                <span className="block text-sm font-bold">{title}</span>
                <span className="mt-0.5 block text-sm leading-relaxed text-[var(--dim)]">
                  {body}
                </span>
              </span>
            </li>
          ))}
        </ol>
        <a
          href="https://sapient.tari.mw/"
          target="_blank"
          rel="noopener"
          className="dl-press mt-3 block rounded-full py-3 text-center text-base font-bold"
          style={{ background: "var(--accent)", color: "#fff" }}
        >
          Get Sapient, the free Tari wallet
        </a>
        <p className="mt-1.5 text-center text-xs text-[var(--dim)]">
          sapient.tari.mw · Free · You can stop after any step and nothing
          here changes.
        </p>

        <SectionTitle>Questions people ask</SectionTitle>
        <div className="space-y-2">
          {WALLET_FAQ.map(([q, a]) => (
            <details
              key={q}
              className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
            >
              <summary className="cursor-pointer text-sm font-bold">{q}</summary>
              <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{a}</p>
            </details>
          ))}
        </div>

        <p className="mt-4 dl-zoom rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-center text-xs leading-relaxed text-[var(--dim)]">
          Still unsure? Skip the wallet entirely. Join with your email and
          Doorlist works in full. You can come back to this guide any time
          from the welcome screen, a ticket, or your profile.
        </p>
      </div>
    </div>
  );
}

/* ---------------- Discover ---------------- */

/* Live indexer status for the event board: read fresh from the public
   Tari Ootle indexers on every open, never stored, so the board always
   shows the network as it is right now. */
function IndexerStatusStrip() {
  const statusQ = useQuery({
    queryKey: ["indexer-status"],
    queryFn: () => api.getIndexerStatus({}),
  });
  const nets = statusQ.data?.networks ?? [];
  return (
    <div className="mt-4 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-bold">
          <span
            aria-hidden="true"
            className="dl-live-dot inline-block h-2.5 w-2.5 rounded-full"
            style={{
              background:
                nets.length > 0 && nets.every((n) => n.ok)
                  ? "var(--lime-bright)"
                  : "var(--accent)",
            }}
          />
          Tari network
        </p>
        <button
          type="button"
          aria-label="Refresh the live Tari network status"
          disabled={statusQ.isFetching}
          onClick={() => statusQ.refetch()}
          className="dl-press rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold"
        >
          {statusQ.isFetching ? "Checking…" : "Refresh"}
        </button>
      </div>
      {statusQ.isPending && (
        <p className="mt-2 text-sm text-[var(--dim)]">Checking Tari network…</p>
      )}
      {statusQ.isError && (
        <p className="mt-2 text-sm text-[var(--dim)]">
          The status check did not come back. Tap Refresh to try
          Tari network again.
        </p>
      )}
      {nets.length > 0 && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {nets.map((n) => (
            <div
              key={n.network}
              className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-[13px] leading-snug sm:text-sm"
            >
              <p className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="dl-live-dot inline-block h-2 w-2 shrink-0 rounded-full"
                  style={{ background: n.ok ? "var(--lime)" : "var(--accent)" }}
                />
                <span className="font-bold capitalize">{n.network}</span>
                <span className="text-[var(--dim)]">
                  {n.ok ? "working" : "not answering"}
                </span>
              </p>
              {n.ok && (
                <p className="mt-0.5 text-[var(--dim)]">
                  <span className="whitespace-nowrap">
                    Tari network {n.version || "live"}
                  </span>
                  {n.currentEpoch !== null && (
                    <>
                      {" · "}
                      <span className="whitespace-nowrap">
                        step {n.currentEpoch}
                      </span>
                    </>
                  )}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
      {statusQ.data && (
        <p className="mt-2 text-xs text-[var(--dim)]">
          Checked {fmtTime(statusQ.data.checkedAt)} · read live from Tari,
          nothing stored.
        </p>
      )}
    </div>
  );
}

function Discover({
  events,
  loading,
  profile,
  onOpen,
  onCreate,
  needsProfile,
}: {
  events: EventT[];
  loading: boolean;
  profile: ProfileT | null;
  onOpen: (id: number) => void;
  onCreate: () => void;
  needsProfile: () => void;
}) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<CategoryKey | "all">("all");
  const q = search.trim().toLowerCase();
  const shown = events.filter(
    (e) =>
      (category === "all" || e.category === category) &&
      (!q ||
        e.title.toLowerCase().includes(q) ||
        e.venueName.toLowerCase().includes(q) ||
        e.locality.toLowerCase().includes(q) ||
        (CATEGORY_LABEL[e.category] ?? "").toLowerCase().includes(q)),
  );

  // The greeting is personal to whoever is signed in: it reads the
  // nickname on their own account, so every member sees their own
  // name here, never a fixed one.
  const nickname =
    profile?.displayName.trim() || profile?.handle.trim() || "there";
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div>
      <div className="mt-2 px-1">
        <h2 className="font-display text-2xl font-bold break-words sm:text-3xl">Hi {nickname}</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {today} · Good to see you.
        </p>
        <p className="mt-1 text-sm">
          Pick an event, buy a ticket, show the code at the door.
        </p>
      </div>

      <div className="relative mt-4 dl-zoom overflow-hidden rounded-3xl">
        <img
          src={HERO}
          alt="Illustration of friends arriving at a glowing venue door, one holding up a phone with a ticket QR"
          className="h-48 w-full object-cover sm:h-56 lg:h-64"
          loading="eager"
          decoding="async"
        />
        <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-[#14101f]/85 via-transparent p-4 sm:p-5">
          <p className="font-display text-xl leading-tight font-bold text-white min-[420px]:text-2xl sm:text-3xl">
            Happening soon, day and night
          </p>
          <p className="mt-1 text-sm text-white/85">
            The board for Web3 summits, meetups, gigs, markets, parties and
            more.
          </p>
        </div>
      </div>

      <div className="mt-4 flex gap-2">
        <input
          aria-label="Search events by name, venue or area"
          placeholder="Search for an event, a place, or an area…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm"
        />
        <button
          type="button"
          aria-label="Create an event"
          onClick={profile ? onCreate : needsProfile}
          className="shrink-0 rounded-full px-4 py-2 text-sm font-bold whitespace-nowrap"
          style={{ background: "var(--accent)", color: "#fff" }}
        >
          + Create
        </button>
      </div>

      <div
        className="mt-3 flex flex-wrap gap-1.5"
        role="group"
        aria-label="Filter events by kind"
      >
        {[{ key: "all" as const, label: "All events" }, ...CATEGORIES].map(
          (c) => (
            <button
              key={c.key}
              type="button"
              aria-label={`Show ${c.label} events`}
              aria-pressed={category === c.key}
              onClick={() => setCategory(c.key)}
              className="dl-press rounded-full border px-3 py-1.5 text-xs font-bold"
              style={
                category === c.key
                  ? {
                      background: "var(--plum)",
                      color: "#f6f1e7",
                      borderColor: "var(--plum)",
                    }
                  : {
                      background: "var(--surface)",
                      color: "var(--dim)",
                      borderColor: "var(--border)",
                    }
              }
            >
              {c.label}
            </button>
          ),
        )}
      </div>

      {loading && <p className="mt-8 text-center text-sm text-[var(--dim)]">Loading the board…</p>}

      {!loading && shown.length === 0 && (
        <div className="dl-empty mt-6 text-center">
          <p className="font-display text-lg font-semibold">
            {category !== "all"
              ? `No ${CATEGORY_LABEL[category] ?? ""} events yet`
              : events.length === 0
                ? "No events yet"
                : "Nothing matches that search"}
          </p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">
            {category !== "all"
              ? "Be the first to put one on, or pick another kind above."
              : events.length === 0
                ? "Events you create appear here: a Web3 meetup, a conference, a market day, a gig, a party, any of them."
                : "Try a different name, venue or area."}
          </p>
          {(events.length === 0 || category !== "all") && (
            <button
              type="button"
              aria-label={
                category !== "all"
                  ? `Create a ${CATEGORY_LABEL[category] ?? ""} event`
                  : "Create your first event"
              }
              onClick={profile ? onCreate : needsProfile}
              className="mt-4 rounded-full px-5 py-2.5 text-sm font-bold"
              style={{ background: "var(--accent)", color: "#fff" }}
            >
              {category !== "all"
                ? `Create a ${CATEGORY_LABEL[category] ?? ""} event`
                : "Create your first event"}
            </button>
          )}
        </div>
      )}

      <div className="dl-stagger mt-4 grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((ev) => {
          const from = ev.types.reduce(
            (min, t) => (min === null || t.priceTari < min ? t.priceTari : min),
            null as number | null,
          );
          const left = Math.max(0, ev.capacity - ev.sold);
          return (
            <div
              key={ev.id}
              role="button"
              tabIndex={0}
              aria-label={`Open ${ev.title}`}
              onClick={() => onOpen(ev.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onOpen(ev.id);
                }
              }}
              className="dl-event-card flex h-full cursor-pointer flex-col overflow-hidden dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] text-left shadow-sm"
            >
              <div className="relative shrink-0">
                <img
                  src={COVERS[ev.cover]}
                  alt={`Illustrated cover for ${ev.title}`}
                  className="h-36 w-full object-cover sm:h-40"
                  loading="lazy"
                  decoding="async"
                />
                <span className="absolute top-3 left-3 flex gap-1.5">
                  <Chip tone="plum">
                    {CATEGORY_LABEL[ev.category] ?? "Event"}
                  </Chip>
                  {ev.status !== "live" && (
                    <Chip tone="plum">{ev.status}</Chip>
                  )}
                </span>
                <span className="dl-num absolute right-3 bottom-3">
                  <Chip tone="lime">
                    {ev.sold} ticket{ev.sold === 1 ? "" : "s"} sold
                  </Chip>
                </span>
              </div>
              <div className="flex flex-1 flex-col p-4">
                <p className="font-display text-lg leading-snug font-semibold">
                  {ev.title}
                </p>
                <p className="mt-1 text-sm text-[var(--dim)]">
                  {fmtDate(ev.startsAt)} · {fmtTime(ev.startsAt)}
                  {ev.timezone ? ` (${ev.timezone})` : ""} · {ev.venueName}
                  {ev.locality ? `, ${ev.locality}` : ""}
                </p>
                <p className="dl-num mt-auto pt-2 text-sm font-semibold">
                  {from !== null
                    ? from === 0
                      ? "Free entry"
                      : `From ${fmtTari(from)}`
                    : "Tickets at the door"}
                  <span className="ml-2 font-normal text-[var(--dim)]">
                    {left} of {ev.capacity} tickets left
                  </span>
                </p>
                <button
                  type="button"
                  aria-label={
                    left > 0
                      ? `Buy a ticket for ${ev.title}`
                      : `${ev.title} is sold out`
                  }
                  disabled={left === 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(ev.id);
                  }}
                  className="dl-press mt-3 w-full rounded-full px-4 py-2.5 text-sm font-bold"
                  style={
                    left > 0
                      ? { background: "var(--accent)", color: "#fff" }
                      : {
                          background: "var(--surface-2)",
                          color: "var(--dim)",
                        }
                  }
                >
                  {left > 0 ? "Buy ticket" : "Sold out"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <ReferenceEvents search={q} category={category} />
    </div>
  );
}

/* Reference listings: verified Web3 events round the globe, supplied by
   the user with their real dates, cities and official website links.
   Doorlist does not sell their tickets, the organiser does, so every
   card is a link straight out to the official site. Dates are stored
   and shown in UTC so the day never shifts with the viewer's timezone. */
function fmtRefDates(ev: RefEventT): string {
  if (ev.dateNote) return ev.dateNote;
  const dayMonth = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  const full = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const start = new Date(ev.startsAt);
  if (!ev.endsAt) return full.format(start);
  const end = new Date(ev.endsAt);
  const sameMonth =
    start.getUTCFullYear() === end.getUTCFullYear() &&
    start.getUTCMonth() === end.getUTCMonth();
  if (sameMonth) return `${start.getUTCDate()} to ${full.format(end)}`;
  if (start.getUTCFullYear() === end.getUTCFullYear()) {
    return `${dayMonth.format(start)} to ${full.format(end)}`;
  }
  return `${full.format(start)} to ${full.format(end)}`;
}

function ReferenceEvents({
  search,
  category,
}: {
  search: string;
  category: CategoryKey | "all";
}) {
  const refQ = useQuery({
    queryKey: ["reference-events"],
    queryFn: () => api.listReferenceEvents({}),
  });
  if (category !== "all" && category !== "web3") return null;
  const all = refQ.data?.events ?? [];
  const shown = all.filter(
    (e) =>
      !search ||
      e.name.toLowerCase().includes(search) ||
      e.city.toLowerCase().includes(search) ||
      e.country.toLowerCase().includes(search),
  );
  if (!refQ.data || shown.length === 0) return null;
  return (
    <section className="mt-10">
      <h2 className="font-display text-xl font-bold">
        Web3 around the world
      </h2>
      <p className="mt-1 max-w-xl text-sm text-[var(--dim)]">
        Real Web3 events round the globe, listed for reference. Doorlist
        does not sell tickets for these events, the organiser does. Tap a
        listing to open its official site and buy there.
      </p>
      <div className="dl-stagger mt-4 grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((ev) => (
          <a
            key={ev.id}
            href={ev.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`${ev.name}, official site, opens in a new tab`}
            className="dl-press block h-full dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left shadow-sm"
          >
            <span className="flex items-start justify-between gap-3">
              <span className="font-display text-lg leading-snug font-semibold">
                {ev.name}
              </span>
              <Chip tone={ev.online ? "lime" : "plum"}>
                {ev.online ? "Online" : "Web3 event"}
              </Chip>
            </span>
            <span className="mt-1 block text-sm text-[var(--dim)]">
              {fmtRefDates(ev)}
              {ev.online
                ? " · Online"
                : ` · ${ev.venue ? `${ev.venue}, ` : ""}${ev.city}, ${ev.country}`}
            </span>
            <span className="mt-3 flex items-center justify-between gap-3 text-sm font-semibold">
              <span>Tickets from the organiser</span>
              <span style={{ color: "var(--accent-text)" }}>
                Official site <span aria-hidden="true">↗</span>
              </span>
            </span>
          </a>
        ))}
      </div>
    </section>
  );
}

function LiveFeed() {
  const feedQ = useQuery({ queryKey: ["live-feed"], queryFn: () => api.getLiveFeed({}) });
  const feed = feedQ.data;
  const shortAddr = (a: string) =>
    a.length > 20 ? `${a.slice(0, 10)}…${a.slice(-6)}` : a;
  return (
    <section>
      <SectionTitle>What&apos;s happening on Tari</SectionTitle>
      <p className="mb-3 text-sm text-[var(--dim)]">
        This is Tari&apos;s live record. It updates by itself.
      </p>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <span
              aria-hidden="true"
              className="dl-live-dot inline-block h-2.5 w-2.5 rounded-full"
              style={{ background: feed?.ok ? "var(--lime-bright)" : "var(--accent)" }}
            />
            {feed
              ? feed.ok
                ? "Tari network is working"
                : "Tari network is not answering right now"
              : "Checking Tari network…"}
          </p>
          <button type="button" aria-label="Refresh what's happening on Tari" onClick={() => feedQ.refetch()} className="dl-press rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold">Refresh</button>
        </div>
        {feed && (
          <>
            <p className="mt-3 text-xs text-[var(--dim)]">Checked {fmtTime(feed.checkedAt)} · {fmtDate(feed.checkedAt)}.</p>
            <details className="mt-3 rounded-2xl bg-[var(--surface-2)] p-3">
              <summary className="cursor-pointer text-sm font-bold">
                Details
              </summary>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="rounded-2xl bg-[var(--surface)] p-3 text-center"><p className="text-[11px] font-bold tracking-wide text-[var(--dim)]">TARI NETWORK VERSION</p><p className="dl-num mt-1 text-sm font-bold">{feed.version || "—"}</p></div>
                <div className="rounded-2xl bg-[var(--surface)] p-3 text-center"><p className="text-[11px] font-bold tracking-wide text-[var(--dim)]">EPOCH</p><p className="dl-num mt-1 text-sm font-bold">{feed.epoch ?? "—"}</p></div>
              </div>
              <h4 className="mt-4 text-sm font-bold">Other apps on Tari</h4>
              <div className="mt-2 divide-y divide-[var(--border)]">
                {feed.templates.slice(0, 3).map((t) => (
                  <div key={t.address} className="flex flex-col gap-0.5 py-2 min-[560px]:flex-row min-[560px]:items-baseline min-[560px]:justify-between min-[560px]:gap-3">
                    <p className="min-w-0 truncate text-sm font-semibold">{t.name}</p>
                    <p className="dl-num font-mono text-[11px] break-all text-[var(--dim)] min-[560px]:shrink-0 min-[560px]:text-xs min-[560px]:break-normal">template_{shortAddr(t.address)} · epoch {t.epoch}</p>
                  </div>
                ))}
                {feed.templates.length === 0 && <p className="py-2 text-sm text-[var(--dim)]">No apps returned right now.</p>}
              </div>
              <h4 className="mt-4 text-sm font-bold">Recent payments on Tari</h4>
              <div className="mt-2 space-y-1.5">
                {feed.recent.slice(0, 3).map((tx) => (
                  <p key={tx.id} className="truncate rounded-xl bg-[var(--surface)] px-3 py-2 font-mono text-xs"><strong>{tx.outcome}</strong> · {shortAddr(tx.id)} · fee {tx.fees} µT</p>
                ))}
                {feed.recent.length === 0 && <p className="text-sm text-[var(--dim)]">No recent payments returned right now.</p>}
              </div>
            </details>
          </>
        )}
        {feedQ.isError && <p className="mt-3 text-sm font-medium text-[var(--accent-text)]">Tari&apos;s record did not come back. Tap Refresh to try again.</p>}
      </div>
    </section>
  );
}

/* ---------------- Event detail ---------------- */

function EventDetail({
  ev,
  profile,
  friends,
  onClose,
  onMap,
  needsProfile,
  onGuide,
}: {
  ev: EventT;
  profile: ProfileT | null;
  friends: FriendT[];
  onClose: () => void;
  onMap: (id: number) => void;
  needsProfile: () => void;
  onGuide: () => void;
}) {
  const queryClient = useQueryClient();
  const accessQ = useQuery({
    queryKey: ["chat-access", ev.id],
    queryFn: () => api.chatAccess({ eventId: ev.id }),
  });
  const goingQ = useQuery({
    queryKey: ["going", ev.id],
    queryFn: () => api.listGoing({ eventId: ev.id }),
  });
  const access = accessQ.data;
  const going = goingQ.data?.going ?? [];
  const selfGoing = going.some((g) => g.isSelf);
  const place = placeOf(ev);
  const dirUrl = mapsDirectionsUrl(place, { travelmode: "walking" });
  const searchUrl = mapsSearchUrl(place);

  const setGoing = useMutation({
    mutationFn: async (args: {
      friendId: number | null;
      isSelf: boolean;
      going: boolean;
    }) => await api.setGoing({ eventId: ev.id, ...args }),
    onError: () => {},
  });

  return (
    <div className="dl-sheet fixed inset-0 z-40 overflow-y-auto bg-[var(--bg)]">
      <div className="mx-auto max-w-2xl px-4 pb-16">
        <div className="sticky top-0 z-10 -mx-4 bg-[var(--bg)]/90 px-4 pt-safe backdrop-blur">
          <button
            type="button"
            aria-label="Back to the board"
            onClick={onClose}
            className="mt-2 mb-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-semibold"
          >
            ← Board
          </button>
        </div>

        <img
          src={COVERS[ev.cover]}
          alt={`Illustrated cover for ${ev.title}`}
          className="h-52 w-full rounded-3xl object-cover sm:h-64 lg:h-72"
          loading="eager"
          decoding="async"
        />
        <h2 className="font-display mt-4 text-3xl leading-tight font-bold">
          {ev.title}
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {fmtDate(ev.startsAt)} · {fmtTime(ev.startsAt)}
          {ev.timezone ? ` (${ev.timezone})` : ""} · by {ev.organiserName}
        </p>
        {ev.description && <p className="mt-3 text-sm leading-relaxed">{ev.description}</p>}

        <div className="mt-4 flex flex-wrap gap-2">
          <Chip tone="plum">{CATEGORY_LABEL[ev.category] ?? "Event"}</Chip>
          <Chip>{ev.sold} tickets in</Chip>
          <Chip>{fmtTari(ev.revenueTari)} sold in total</Chip>
        </div>

        <SectionTitle>Venue &amp; getting there</SectionTitle>
        <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-semibold">{ev.venueName}</p>
          <p className="text-sm text-[var(--dim)]">
            {[ev.address, ev.locality].filter(Boolean).join(", ") ||
              "Address shared by the organiser"}
          </p>
          {ev.entrance && (
            <p className="mt-1 text-sm">Entrance: {ev.entrance}</p>
          )}
          {ev.zone && <p className="text-sm">Inside: {ev.zone}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              aria-label={`See ${ev.title} on the map with 3D directions`}
              onClick={() => onMap(ev.id)}
              className="rounded-full px-4 py-2 text-sm font-bold"
              style={{ background: "var(--plum)", color: "#f6f1e7" }}
            >
              Map &amp; 3D directions
            </button>
            {dirUrl && (
              <a
                href={dirUrl}
                target="_blank"
                rel="noopener"
                className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold"
              >
                Directions
              </a>
            )}
            {searchUrl && (
              <a
                href={searchUrl}
                target="_blank"
                rel="noopener"
                className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-semibold"
              >
                Open in maps
              </a>
            )}
          </div>
        </div>

        <SectionTitle>Tickets</SectionTitle>
        <div className="space-y-3">
          {ev.types.map((t) => (
            <TicketTypeCard
              key={t.id}
              ev={ev}
              type={t}
              profile={profile}
              needsProfile={needsProfile}
              onGuide={onGuide}
            />
          ))}
          {ev.types.length === 0 && (
            <p className="text-sm text-[var(--dim)]">
              No ticket types yet. The organiser adds them at creation.
            </p>
          )}
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">
          The price is fixed the moment you buy and printed on your
          ticket. The money figure beside it is the equivalent the
          organiser quoted at that moment. Refunds are in full until{" "}
          {ev.refundCutoffHours}h before the start, and resale inside Doorlist
          is capped at the price you paid.
        </p>

        <SplitSection ev={ev} profile={profile} friends={friends} />

        <SectionTitle>Going together</SectionTitle>
        <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="text-sm text-[var(--dim)]">
            Opt in only. Nobody can see who bought a ticket, and people appear
            here only when they choose to.
          </p>
          <label className="mt-3 flex min-h-11 cursor-pointer items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-sm font-semibold">
              {profile && (
                <Avatar
                  name={profile.displayName}
                  style={profile.avatarStyle}
                  hue={profile.avatarHue}
                  frame={profile.frame}
                  size={30}
                  imageUrl={profile.avatarImageUrl}
                />
              )}
              I&apos;m going
            </span>
            <input
              type="checkbox"
              aria-label="Mark yourself as going to this event"
              checked={selfGoing}
              disabled={!profile}
              onChange={(e) =>
                setGoing.mutate({
                  friendId: null,
                  isSelf: true,
                  going: e.target.checked,
                })
              }
              className="h-5 w-5"
            />
          </label>
          {friends
            .filter((f) => f.status === "friend")
            .map((f) => {
              const isGoing = going.some((g) => g.friendId === f.id);
              return (
                <label
                  key={f.id}
                  className="flex min-h-11 cursor-pointer items-center justify-between gap-3 border-t border-[var(--border)]"
                >
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <Avatar
                      name={f.name}
                      style={f.avatarStyle}
                      hue={f.avatarHue}
                      size={30}
                      going={isGoing}
                      imageUrl={f.avatarImageUrl}
                    />
                    {f.name}
                  </span>
                  <input
                    type="checkbox"
                    aria-label={`Mark ${f.name} as going to this event`}
                    checked={isGoing}
                    onChange={(e) =>
                      setGoing.mutate({
                        friendId: f.id,
                        isSelf: false,
                        going: e.target.checked,
                      })
                    }
                    className="h-5 w-5"
                  />
                </label>
              );
            })}
          {going.length > 0 && (
            <p className="mt-2 text-xs text-[var(--dim)]">
              Going: {going.map((g) => g.name).join(", ")}
            </p>
          )}
        </div>

        <SectionTitle>Event chat</SectionTitle>
        {access?.canChat ? (
          <ChatBox ev={ev} isOrganiser={access.isOrganiser} />
        ) : (
          <div className="dl-zoom rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
            This chat is for ticket holders and the organiser only. Buy a
            ticket above, claim one with a claim link, or join a split buy,
            then the chat opens here.{" "}
            {queryClient && access === undefined ? "Checking…" : ""}
          </div>
        )}
      </div>
    </div>
  );
}

function TicketTypeCard({
  ev,
  type,
  profile,
  needsProfile,
  onGuide,
}: {
  ev: EventT;
  type: EventT["types"][number];
  profile: ProfileT | null;
  needsProfile: () => void;
  onGuide: () => void;
}) {
  const [holder, setHolder] = useState("");
  const [boughtCode, setBoughtCode] = useState<string | null>(null);
  const [claimCode, setClaimCode] = useState("");
  const [claimName, setClaimName] = useState("");
  const [claimedCode, setClaimedCode] = useState<string | null>(null);
  const [buyError, setBuyError] = useState("");
  const [claimError, setClaimError] = useState("");
  const [payBusy, setPayBusy] = useState(false);
  // Cancelling a payment stops the UI waiting, and the flag below
  // stops the ticket being issued if the wallet answers afterwards:
  // buyOnChainOrFail checks it before issuing, and the wallet
  // transfer path checks it before calling buy.mutate.
  const [boughtTx, setBoughtTx] = useState("");
  const [boughtSaved, setBoughtSaved] = useState(0);
  // Stop-and-ask state: when the event is on Tari but no wallet is
  // linked, a tap on Buy ticket opens a choice instead of silently
  // issuing an app ticket. See ./buy-ticket.
  const [buyChoice, setBuyChoice] = useState(false);
  const [linkingWallet, setLinkingWallet] = useState(false);
  const buyGuardRef = useRef(new BuyGuard());
  // One buy intent per buy: the key is issued by the SERVER
  // (startBuyIntent), not made up on the client — a client-chosen
  // key used to be a bearer credential anyone could replay. The key
  // is made once when a buy starts, reused on a retry of that same
  // intent (the server returns the ticket already issued instead of
  // a second one), and cleared when the buy succeeds so a new buy
  // gets a new key.
  const buyKeyRef = useRef<string | null>(null);
  const ensureBuyIntent = async () => {
    if (!buyKeyRef.current) {
      const intent = await api.startBuyIntent({
        ticketTypeId: type.id,
        buyerAccountId: profile?.accountId ?? null,
      });
      buyKeyRef.current = intent.idempotencyKey;
    }
    return buyKeyRef.current;
  };
  const payCancelRef = useRef(false);
  const queryClient = useQueryClient();
  const left = type.quantity - type.sold;

  const configQ = useQuery({
    queryKey: ["tari-config"],
    queryFn: () => api.getTariConfig({}),
  });
  const paymentAddress = configQ.data?.config?.tariPaymentAddress ?? "";
  const componentAddress = configQ.data?.config?.componentAddress ?? "";
  // The 25% wallet discount follows the account, worked out again on the
  // server at purchase. The wallet price is what a linked wallet pays.
  const walletEligible = !!profile?.walletConnected && type.priceTari > 0;
  const walletPrice = type.walletPriceTari;
  // Where this buy goes (see ./buy-ticket). The card reads the LINKED
  // wallet on the profile, not the live session on this page: a member
  // who only connected on the Live tab still looks walletless here
  // until the wallet is linked, and the Live tab now links it too.
  const buyPath = decideBuyPath({
    walletLinked: walletEligible,
    componentAddress,
    paymentAddress,
    priceTari: type.priceTari,
  });
  const onChainBuy = buyPath === "on-chain";
  const walletPay = buyPath === "wallet-transfer";
  // On-chain tickets pay the template's full face price. The template
  // takes the price fixed when the event was created and refuses
  // anything under it, so the 25% wallet discount cannot apply to a
  // ticket bought on Tari. Only wallet transfers and app tickets
  // carry the discounted price.
  const chargePrice = onChainBuy
    ? onChainTicketPrice(type.priceTari)
    : walletEligible
      ? walletPrice
      : type.priceTari;

  const buy = useMutation({
    mutationFn: async (pay: { txId: string; network: string }) =>
      await api.buyTicket({
        ticketTypeId: type.id,
        holderName: holder.trim() || profile?.displayName || "",
        buyerAccountId: profile?.accountId ?? null,
        txId: pay.txId,
        network: pay.network,
        // The key for this buy intent, made when the buy started:
        // a retry of the same intent reuses it, so the server
        // returns the ticket already issued instead of a second one.
        idempotencyKey: buyKeyRef.current ?? "",
      }),
    onSuccess: (r) => {
      setBoughtCode(r.code);
      setBoughtTx(r.txId);
      setBoughtSaved(r.discountTari);
      setBuyError("");
      // This intent is done: a later buy on this card gets a new key.
      buyKeyRef.current = null;
    },
    onError: (e) => setBuyError(e.message),
    // The guard is released when the buy settles, not when the
    // mutate call returns, so a second tap cannot slip in while
    // the server is still working. handleBuy also releases it in
    // its finally; releasing twice is harmless.
    onSettled: () => buyGuardRef.current.finish(),
  });

  const handleBuy = async () => {
    if (!profile) {
      needsProfile();
      return;
    }
    if (!holder.trim() && !profile.displayName) {
      setBuyError("Add a holder name first.");
      return;
    }
    // One buy at a time: a second fast tap is refused before anything
    // starts, so a double tap can never issue two tickets.
    if (!buyGuardRef.current.tryStart()) return;
    payCancelRef.current = false;
    setBuyError("");
    try {
      // The server issues the intent key first: without it the buy
      // is refused, so a failed intent stops everything before any
      // payment is attempted.
      await ensureBuyIntent();
      if (buyPath === "app-record-choice") {
        // The event is on Tari but no wallet is linked. Never issue
        // an app ticket silently here: stop and ask first.
        setBuyChoice(true);
        return;
      }
      if (onChainBuy) {
        setPayBusy(true);
        try {
          // A failed on-chain payment issues nothing: buyOnChainOrFail
          // only issues the ticket after the wallet returns a
          // transaction id, so the member keeps the ticket unbought
          // and can try again.
          await buyOnChainOrFail({
            amount: chargePrice,
            componentAddress,
            payOnChain: (amount) =>
              payOnChainBuyTicket(amount, componentAddress),
            issueTicket: (pay) => buy.mutate(pay),
            cancelled: () => payCancelRef.current,
          });
        } catch (e) {
          setBuyError(walletErrorText(e, "pay"));
        } finally {
          setPayBusy(false);
        }
        return;
      }
      if (!walletPay) {
        // No on-chain event exists, so an app ticket is the only kind
        // there is, and the card already says so in plain words below.
        buyAppTicket({
          confirmed: true,
          issueTicket: (pay) => buy.mutate(pay),
        });
        return;
      }
      setPayBusy(true);
      try {
        const txId = await payWithSapientWallet(chargePrice, paymentAddress);
        if (payCancelRef.current) {
          setBuyError("Payment cancelled. Nothing was bought.");
          return;
        }
        buy.mutate({
          txId,
          network:
            profile.walletNetwork || configQ.data?.config?.network || "",
        });
      } catch (e) {
        setBuyError(walletErrorText(e, "pay"));
      } finally {
        setPayBusy(false);
      }
    } catch (e) {
      // The buy intent itself failed (sold out, or the server refused
      // it): nothing was paid and nothing was issued.
      setBuyError(e instanceof Error ? e.message : "Could not start the buy. Try again.");
    } finally {
      buyGuardRef.current.finish();
    }
  };

  // From the stop-and-ask choice: connect the wallet, link it to this
  // account so the buy box sees it, then buy on Tari at the full face
  // price. A failure here issues nothing and leaves the choice open.
  const handleConnectAndBuyOnChain = async () => {
    if (!profile?.accountId) {
      needsProfile();
      return;
    }
    if (!buyGuardRef.current.tryStart()) return;
    payCancelRef.current = false;
    setBuyError("");
    setLinkingWallet(true);
    try {
      // The server issues the intent key first: without it the buy
      // is refused, so a failed intent stops everything before any
      // payment is attempted.
      await ensureBuyIntent();
      const w = await withTimeout(
        connectSapientWalletProven(),
        120000,
        "The wallet did not answer in 2 minutes, so nothing was bought. Try again in a moment.",
      );
      await api.connectWallet({
        accountId: profile.accountId,
        walletAddress: w.walletAddress,
        network: w.network,
        challenge: w.challenge,
        publicNonce: w.publicNonce,
        signature: w.signature,
      });
      queryClient.invalidateQueries({ queryKey: ["profile"] });
      setBuyChoice(false);
      setPayBusy(true);
      try {
        await buyOnChainOrFail({
          amount: onChainTicketPrice(type.priceTari),
          componentAddress,
          payOnChain: (amount) =>
            payOnChainBuyTicket(amount, componentAddress),
          issueTicket: (pay) => buy.mutate(pay),
          cancelled: () => payCancelRef.current,
        });
      } finally {
        setPayBusy(false);
      }
    } catch (e) {
      setBuyError(walletErrorText(e, "pay"));
    } finally {
      setLinkingWallet(false);
      buyGuardRef.current.finish();
    }
  };
  const claim = useMutation({
    mutationFn: async () =>
      await api.claimTicket({
        claimCode: claimCode.trim(),
        holderName: claimName.trim(),
      }),
    onSuccess: (r) => {
      setClaimedCode(r.code);
      setClaimError("");
    },
    onError: (e) => setClaimError(e.message),
  });

  return (
    <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-display text-lg font-semibold">{type.name}</p>
          <span className="mt-2 inline-block">
            <Chip tone="plum">
              {left > 0 ? `${left} left` : "Sold out"}
            </Chip>
          </span>
          <p className="dl-num mt-1 text-sm text-[var(--dim)]">
            {type.sold} sold
          </p>
        </div>
        <div className="text-right">
          {walletEligible && !onChainBuy ? (
            <>
              <p className="dl-num font-display text-2xl font-bold">
                {fmtTari(walletPrice)}
              </p>
              <p className="dl-num text-xs text-[var(--dim)]">
                <s>{fmtTari(type.priceTari)}</s> · wallet price
              </p>
              <span className="mt-1 inline-block">
                <Chip tone="lime">25% off with your Tari wallet</Chip>
              </span>
            </>
          ) : (
            <>
              <p className="dl-num font-display text-2xl font-bold">
                {type.priceTari === 0 ? "Free" : fmtTari(type.priceTari)}
              </p>
              {type.priceTari > 0 && !onChainBuy && (
                <p className="text-xs font-semibold" style={{ color: "var(--lime-text)" }}>
                  {fmtTari(walletPrice)} with a Tari wallet · 25% off
                </p>
              )}
            </>
          )}
          {type.fiatLabel && (
            <p className="text-xs text-[var(--dim)]">≈ {type.fiatLabel} at purchase</p>
          )}
        </div>
      </div>

      {ev.status === "live" && left > 0 && (
        <div className="mt-3 space-y-3">
          <div className="flex gap-2">
            <input
              {...FIELDS.buyTicket.holderName}
              aria-label={`Holder name for ${type.name}`}
              placeholder={profile ? `Holder (you: ${profile.displayName})` : "Holder name"}
              value={holder}
              onChange={(e) => setHolder(e.target.value)}
              className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            />
            <button
              type="button"
              aria-label={`Buy a ${type.name} ticket`}
              disabled={buy.isPending || payBusy || linkingWallet || !!boughtCode}
              onClick={handleBuy}
              className="dl-press rounded-full px-4 py-2 text-sm font-bold"
              style={{ background: "var(--accent)", color: "#fff" }}
            >
              {boughtCode
                ? "Ticket issued"
                : payBusy
                  ? "Waiting for wallet…"
                  : buy.isPending
                    ? "Issuing…"
                    : walletPay || onChainBuy
                      ? "Pay with Tari wallet"
                      : "Buy ticket"}
            </button>
          </div>
          {buyChoice && (
            <div className="rounded-2xl bg-[var(--surface-2)] p-3">
              <p className="text-sm font-semibold">
                This event is on Tari. How do you want to buy?
              </p>
              <p className="mt-1 text-xs text-[var(--dim)]">
                A real ticket on Tari needs your wallet connected, and it
                costs the full {fmtTari(type.priceTari)} — the template
                takes the full ticket price. An app ticket is saved in
                Doorlist only and is not a real ticket on Tari.
              </p>
              <div className="mt-2 flex flex-col gap-2">
                <button
                  type="button"
                  disabled={linkingWallet || payBusy || buy.isPending}
                  onClick={() => void handleConnectAndBuyOnChain()}
                  className="dl-press rounded-full px-4 py-2 text-sm font-bold"
                  style={{ background: "var(--accent)", color: "#fff" }}
                >
                  {linkingWallet
                    ? "Connecting wallet…"
                    : "Connect wallet and buy on Tari"}
                </button>
                <button
                  type="button"
                  disabled={buy.isPending || payBusy}
                  onClick={() => {
                    void (async () => {
                      // Same single flight guard as Buy ticket: the
                      // disabled flag only flips after a re-render, so
                      // a fast double tap could otherwise issue two
                      // app tickets. The guard releases on settle.
                      if (!buyGuardRef.current.tryStart()) return;
                      try {
                        await ensureBuyIntent();
                      } catch (e) {
                        setBuyError(
                          e instanceof Error
                            ? e.message
                            : "Could not start the buy. Try again.",
                        );
                        buyGuardRef.current.finish();
                        return;
                      }
                      setBuyChoice(false);
                      buyAppTicket({
                        confirmed: true,
                        issueTicket: (pay) => buy.mutate(pay),
                      });
                    })();
                  }}
                  className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
                >
                  Buy an app ticket instead (not on Tari)
                </button>
              </div>
            </div>
          )}
          {walletPay && (
            <p className="text-xs text-[var(--dim)]">
              Pays {fmtTari(chargePrice)} from your linked Tari wallet to the
              organiser, with your 25% wallet discount taken off. The
              transaction id is recorded on your ticket.
            </p>
          )}
          {onChainBuy && (
            <p className="text-xs text-[var(--dim)]">
              Pays {fmtTari(type.priceTari)} on Tari for this event.
              The template takes the full ticket price, so the 25%
              wallet discount does not apply to a ticket bought on
              Tari. The payment reference Sapient gives you is saved
              on your ticket.
            </p>
          )}
          {payBusy && (
            <div>
              <button
                type="button"
                aria-label="Cancel this payment"
                onClick={() => {
                  payCancelRef.current = true;
                  setPayBusy(false);
                  setBuyError("Payment cancelled. Nothing was bought.");
                }}
                className="dl-press rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
              >
                Cancel payment
              </button>
            </div>
          )}
          {buyPath === "app-record-choice" && !buyChoice && (
            <p className="text-xs text-[var(--dim)]">
              This event is on Tari. Connect your wallet to buy a real
              ticket, or buy an app ticket instead — an app ticket is
              saved in Doorlist only.
            </p>
          )}
          {!componentAddress && (
            <p className="text-xs text-[var(--dim)]">
              This ticket is saved in Doorlist, not a real ticket on Tari
              yet. The demo event has not been put on Tari yet.
            </p>
          )}
          {walletEligible && !paymentAddress && !componentAddress && (
            <p className="text-xs text-[var(--dim)]">
              Your wallet is linked, so the 25% wallet discount is yours and
              the price above already includes it. No payment address is
              saved for this event yet, so this ticket is saved in Doorlist
              and no wallet payment is taken.
            </p>
          )}
          {!walletEligible && !onChainBuy && type.priceTari > 0 && (
            <p className="text-xs text-[var(--dim)]">
              Paying with a Tari wallet instead? This ticket would cost{" "}
              {fmtTari(walletPrice)}, saving you{" "}
              {fmtTari(type.priceTari - walletPrice)}.{" "}
              <button
                type="button"
                aria-label="Read how to get a Tari wallet and save 25 percent"
                onClick={onGuide}
                className="font-bold underline"
                style={{ color: "var(--text)" }}
              >
                How to get a wallet
              </button>
            </p>
          )}
          {buyError && <p className="text-sm font-medium text-[var(--accent-text)]">{buyError}</p>}
          {boughtCode && (
            <p className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm">
              Ticket issued. Door code <strong>{boughtCode}</strong>. Find
              the full ticket under Tickets.
              {boughtSaved > 0 &&
                ` Wallet discount applied: you saved ${fmtTari(boughtSaved)}.`}
              {boughtTx &&
                ` Paid on Tari: payment reference ${boughtTx.slice(0, 16)}…`}
              {!boughtTx &&
                " This ticket is saved in Doorlist, not a real ticket on Tari yet."}
            </p>
          )}

          <details>
            <summary className="cursor-pointer text-sm font-semibold">
              No wallet? Claim with a link instead
            </summary>
            <p className="mt-1 text-xs text-[var(--dim)]">
              The organiser creates a one time claim link in the Organiser
              tab. Paste it here and the ticket is saved to your name. No
              wallet needed.
            </p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                {...FIELDS.claimTicket.claimCode}
                aria-label="Claim link code"
                placeholder="CLAIMXXXXXXXX"
                value={claimCode}
                onChange={(e) => setClaimCode(e.target.value)}
                className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
              />
              <input
                {...FIELDS.claimTicket.holderName}
                aria-label="Your name for the claimed ticket"
                placeholder="Your name"
                value={claimName}
                onChange={(e) => setClaimName(e.target.value)}
                className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
              />
              <button
                type="button"
                aria-label="Claim your ticket with this link"
                disabled={claim.isPending}
                onClick={() => {
                  if (!claimCode.trim()) {
                    setClaimError("Paste the claim link code first.");
                    return;
                  }
                  if (!claimName.trim()) {
                    setClaimError("Add your name so the ticket is yours.");
                    return;
                  }
                  claim.mutate();
                }}
                className="rounded-full px-4 py-2 text-sm font-bold"
                style={{ background: "var(--plum)", color: "#f6f1e7" }}
              >
                {claim.isPending ? "Minting…" : "Claim ticket"}
              </button>
            </div>
            {claimError && <p className="mt-1 text-sm font-medium text-[var(--accent-text)]">{claimError}</p>}
            {claimedCode && (
              <p className="mt-2 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm">
                Claimed. Your door code is <strong>{claimedCode}</strong>.
                Find it under Tickets.
              </p>
            )}
          </details>
        </div>
      )}
      {ev.status !== "live" && (
        <p className="mt-2 text-sm text-[var(--dim)]">
          This event is {ev.status}, so sales are closed.
        </p>
      )}
    </div>
  );
}

function SplitSection({
  ev,
  profile,
  friends,
}: {
  ev: EventT;
  profile: ProfileT | null;
  friends: FriendT[];
}) {
  const splitsQ = useQuery({
    queryKey: ["splits", ev.id],
    queryFn: () => api.listSplits({ eventId: ev.id }),
  });
  const [typeId, setTypeId] = useState<number | null>(null);
  const [qty, setQty] = useState(2);
  const [expiryHours, setExpiryHours] = useState(48);
  const [picked, setPicked] = useState<number[]>([]);
  const [extraNames, setExtraNames] = useState("");
  const [includeSelf, setIncludeSelf] = useState(true);
  const [splitError, setSplitError] = useState("");
  const [payMsg, setPayMsg] = useState("");

  const chosenType = ev.types.find((t) => t.id === typeId) ?? ev.types[0];

  const createSplit = useMutation({
    mutationFn: async (payerNames: string[]) =>
      await api.createSplit({
        eventId: ev.id,
        ticketTypeId: chosenType?.id ?? 0,
        title: "",
        quantity: qty,
        payerNames,
        expiresInHours: expiryHours,
      }),
    onSuccess: () => setSplitError(""),
    onError: (e) => setSplitError(e.message),
  });
  const payShare = useMutation({
    mutationFn: async (shareId: number) => await api.payShare({ shareId }),
    onSuccess: (r) =>
      setPayMsg(
        r.completed
          ? "Everyone has paid. A ticket is saved for every payer."
          : "Share paid. The order completes when every share is in.",
      ),
    onError: (e) => setPayMsg(e.message),
  });

  return (
    <>
      <SectionTitle>Group split buy</SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm text-[var(--dim)]">
          Split one ticket order with your people. It is all or nothing:
          when every share is paid in time, a ticket is saved for each
          payer. Until then, nobody has a half finished order, and when
          the time you pick runs out the split closes with no ticket made.
        </p>
        {ev.status === "live" && ev.types.length > 0 && (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Ticket type for the split buy"
                value={chosenType?.id ?? ""}
                onChange={(e) => setTypeId(Number(e.target.value))}
                className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
              >
                {ev.types.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · {fmtTari(t.priceTari)}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-sm">
                Tickets
                <input
                  {...FIELDS.createSplit.quantity}
                  aria-label="How many tickets in the split order"
                  type="number"
                  value={qty}
                  onChange={(e) => setQty(Number(e.target.value) || 1)}
                  className="w-16 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                Runs out in
                <select
                  aria-label="How long the split buy stays open"
                  value={expiryHours}
                  onChange={(e) => setExpiryHours(Number(e.target.value))}
                  className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
                >
                  <option value={24}>24 hours</option>
                  <option value={48}>48 hours</option>
                  <option value={72}>72 hours</option>
                  <option value={168}>7 days</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              {profile && (
                <label className="flex cursor-pointer items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1.5 text-sm">
                  <input
                    type="checkbox"
                    aria-label="Include yourself in the split"
                    checked={includeSelf}
                    onChange={(e) => setIncludeSelf(e.target.checked)}
                    className="h-4 w-4"
                  />
                  {profile.displayName} (you)
                </label>
              )}
              {friends
                .filter((f) => f.status === "friend")
                .map((f) => (
                  <label
                    key={f.id}
                    className="flex cursor-pointer items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1.5 text-sm"
                  >
                    <input
                      type="checkbox"
                      aria-label={`Include ${f.name} in the split`}
                      checked={picked.includes(f.id)}
                      onChange={(e) =>
                        setPicked((p) =>
                          e.target.checked
                            ? [...p, f.id]
                            : p.filter((x) => x !== f.id),
                        )
                      }
                      className="h-4 w-4"
                    />
                    {f.name}
                  </label>
                ))}
            </div>
            <input
              aria-label="Extra payer names, separated by commas"
              placeholder="Extra names, comma separated"
              value={extraNames}
              onChange={(e) => setExtraNames(e.target.value)}
              className="w-full rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            />
            <button
              type="button"
              aria-label="Create this split buy"
              disabled={createSplit.isPending}
              onClick={() => {
                const names: string[] = [];
                if (includeSelf && profile) names.push(profile.displayName);
                for (const f of friends) {
                  if (picked.includes(f.id)) names.push(f.name);
                }
                for (const n of extraNames.split(",")) {
                  if (n.trim()) names.push(n.trim());
                }
                if (names.length === 0) {
                  setSplitError("Pick at least one payer: you, a friend, or a name.");
                  return;
                }
                createSplit.mutate(names);
              }}
              className="rounded-full px-4 py-2 text-sm font-bold"
              style={{ background: "var(--lime-bright)", color: "#14101f" }}
            >
              {createSplit.isPending ? "Creating…" : "Start split buy"}
            </button>
            {splitError && <p className="text-sm font-medium text-[var(--accent-text)]">{splitError}</p>}
          </div>
        )}

        <div className="mt-4 space-y-3">
          {(splitsQ.data?.splits ?? []).map((s) => (
            <div
              key={s.id}
              className="rounded-2xl border border-[var(--border)] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-bold">{s.title}</p>
                <Chip tone={s.status === "complete" ? "lime" : "dim"}>
                  {s.status} · {fmtTari(s.totalTari)}
                </Chip>
              </div>
              {s.expiresAt && s.status === "open" && (
                <p className="mt-1 text-xs text-[var(--dim)]">
                  All or nothing: every share must land before{" "}
                  {fmtDate(s.expiresAt)} · {fmtTime(s.expiresAt)}, or the
                  split closes and no ticket is made.
                </p>
              )}
              {s.status === "expired" && (
                <p className="mt-1 text-xs font-semibold text-[var(--accent-text)]">
                  This split ran out of time and closed. No ticket was made.
                </p>
              )}
              <div className="mt-2 space-y-1.5">
                {s.shares.map((sh) => (
                  <div
                    key={sh.id}
                    className="flex items-center justify-between gap-2 text-sm"
                  >
                    <span>
                      {sh.payerName} · {fmtTari(sh.amountTari)}
                    </span>
                    {sh.paid ? (
                      <span className="font-semibold" style={{ color: "var(--lime-text)" }}>
                        Paid
                      </span>
                    ) : s.status === "expired" ? (
                      <span className="font-semibold text-[var(--dim)]">
                        Too late
                      </span>
                    ) : s.status === "open" ? (
                      <button
                        type="button"
                        aria-label={`Pay ${sh.payerName}'s share`}
                        disabled={payShare.isPending}
                        onClick={() => payShare.mutate(sh.id)}
                        className="rounded-full border border-[var(--border)] px-3 py-1 text-xs font-bold"
                      >
                        Pay share
                      </button>
                    ) : (
                      <span className="font-semibold text-[var(--dim)]">
                        Unpaid
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {payMsg && <p className="text-sm font-medium">{payMsg}</p>}
        </div>
      </div>
    </>
  );
}

function ChatBox({
  ev,
  isOrganiser,
}: {
  ev: EventT;
  isOrganiser: boolean;
}) {
  const messagesQ = useQuery({
    queryKey: ["messages", ev.id],
    queryFn: () => api.listMessages({ eventId: ev.id }),
  });
  const ticketsQ = useQuery({
    queryKey: ["tickets"],
    queryFn: () => api.listMyTickets({}),
  });
  const [body, setBody] = useState("");
  const [announce, setAnnounce] = useState(false);
  const [postError, setPostError] = useState("");
  const myTicket = (ticketsQ.data?.tickets ?? []).find(
    (t) => t.eventId === ev.id && t.status !== "refunded",
  );

  const post = useMutation({
    mutationFn: async (args: {
      body: string;
      kind: "text" | "announcement" | "ticket" | "location";
    }) =>
      await api.postMessage({
        eventId: ev.id,
        body: args.body,
        kind: args.kind,
        asOrganiser: isOrganiser && args.kind === "announcement",
      }),
    onSuccess: () => {
      setBody("");
      setPostError("");
    },
    onError: (e) => setPostError(e.message),
  });

  const messages = messagesQ.data?.messages ?? [];
  return (
    <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <p className="text-xs text-[var(--dim)]">
        Ticket holders and the organiser only. You appear under your
        profile name.
      </p>
      <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
        {messages.length === 0 && (
          <p className="text-sm text-[var(--dim)]">
            No messages yet. Say where you are meeting.
          </p>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-2xl px-3 py-2 text-sm ${
              m.kind === "announcement"
                ? "border border-[var(--accent)]"
                : "bg-[var(--surface-2)]"
            }`}
          >
            <p className="text-xs font-bold">
              {m.author}
              {m.authorKind === "organiser" && (
                <span style={{ color: "var(--accent-text)" }}> · organiser</span>
              )}
              {m.kind === "announcement" && " · announcement"}
              {m.kind === "ticket" && " · shared a ticket"}
              {m.kind === "location" && " · shared a location"}
            </p>
            <p className="mt-0.5">{m.body}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <input
          {...FIELDS.postMessage.body}
          aria-label="Message the event group chat"
          placeholder="Message the group…"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
        />
        <button
          type="button"
          aria-label="Send message"
          disabled={post.isPending}
          onClick={() => {
            if (!body.trim()) {
              setPostError("Write a message first.");
              return;
            }
            post.mutate({
              body: body.trim(),
              kind: announce ? "announcement" : "text",
            });
          }}
          className="rounded-full px-4 py-2 text-sm font-bold"
          style={{ background: "var(--accent)", color: "#fff" }}
        >
          Send
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {isOrganiser && (
          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
            <input
              type="checkbox"
              aria-label="Post as an organiser announcement"
              checked={announce}
              onChange={(e) => setAnnounce(e.target.checked)}
              className="h-4 w-4"
            />
            Announcement
          </label>
        )}
        {myTicket && (
          <button
            type="button"
            aria-label="Share your ticket in the chat"
            onClick={() =>
              post.mutate({
                body: `My ticket: ${myTicket.typeName} · code ${myTicket.code}`,
                kind: "ticket",
              })
            }
            className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold"
          >
            Share my ticket
          </button>
        )}
        <button
          type="button"
          aria-label="Share the venue location in the chat"
          onClick={() =>
            post.mutate({
              body: `Meet point: ${ev.venueName}${ev.address ? `, ${ev.address}` : ""}${ev.locality ? `, ${ev.locality}` : ""}${ev.entrance ? ` · ${ev.entrance}` : ""}`,
              kind: "location",
            })
          }
          className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold"
        >
          Share location
        </button>
      </div>
      {postError && <p className="mt-2 text-sm font-medium text-[var(--accent-text)]">{postError}</p>}
    </div>
  );
}

/* ---------------- Tickets ---------------- */

type CollectibleT =
  ApiResponse<typeof api, "listCollectibles">["collectibles"][number];

function Tickets({
  tickets,
  collectibles,
  profile,
}: {
  tickets: TicketT[];
  collectibles: CollectibleT[];
  profile: ProfileT | null;
}) {
  const [view, setView] = useState<"tickets" | "nfts" | "defi" | "play">(
    "tickets",
  );
  const active = tickets.filter((t) => t.status !== "refunded");
  const refunded = tickets.filter((t) => t.status === "refunded");
  return (
    <div>
      <h2 className="font-display mt-2 text-2xl font-bold">Your tickets</h2>
      <p className="text-sm text-[var(--dim)]">
        Show the QR at the door and the organiser scans it to check you
        in. Tap a ticket to flatten it for scanning.
      </p>

      <div
        className="mt-4 flex flex-wrap gap-1.5"
        role="group"
        aria-label="Choose what to see in Tickets"
      >
        {(
          [
            ["tickets", "Tickets"],
            ["nfts", "NFTs and Collectibles"],
            ["defi", "DeFi"],
            ["play", "Play with Soon"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-label={`Show ${label}`}
            aria-pressed={view === key}
            onClick={() => setView(key)}
            className="dl-press rounded-full border px-3 py-1.5 text-xs font-bold"
            style={
              view === key
                ? {
                    background: "var(--plum)",
                    color: "#f6f1e7",
                    borderColor: "var(--plum)",
                  }
                : {
                    background: "var(--surface)",
                    color: "var(--dim)",
                    borderColor: "var(--border)",
                  }
            }
          >
            {label}
          </button>
        ))}
      </div>

      {view === "tickets" && (
        <>
          {active.length === 0 && (
            <div className="dl-empty mt-5 text-center text-sm text-[var(--dim)]">
              No tickets yet. Buy one from the board, claim one with a link, or
              finish a split buy and your ticket lands here with its QR.
            </div>
          )}
          <div className="stage-3d mt-4 space-y-5">
            {active.map((t) => (
              <TicketCard key={t.id} t={t} />
            ))}
          </div>

          {refunded.length > 0 && (
            <>
              <SectionTitle>Refunded</SectionTitle>
              <div className="space-y-2">
                {refunded.map((t) => (
                  <p
                    key={t.id}
                    className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--dim)]"
                  >
                    {t.eventTitle} · {t.typeName} · {t.code} · refunded in full (
                    {fmtTari(t.priceLockedTari)})
                  </p>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {view === "nfts" && (
        <NftsView tickets={tickets} collectibles={collectibles} />
      )}
      {view === "defi" && <DeFiTicketsView tickets={tickets} profile={profile} />}
      {view === "play" && <PlayView />}
    </div>
  );
}

/* NFTs and Collectibles: every ticket is a ticket NFT in the making,
   proof of attendance collectibles are minted only by a valid door
   scan, and the limited edition Soon goes once to each ticket holder.
   The honest note up top says plainly where these records live today. */
function NftsView({
  tickets,
  collectibles,
}: {
  tickets: TicketT[];
  collectibles: CollectibleT[];
}) {
  const soonQ = useQuery({
    queryKey: ["soon-status"],
    queryFn: () => api.getSoonStatus({}),
  });
  const queryClient = useQueryClient();
  const [soonMsg, setSoonMsg] = useState("");
  const claimSoon = useMutation({
    mutationFn: async () => await api.claimSoonCollectible({}),
    onSuccess: (r) => {
      setSoonMsg(`${r.name} is yours. Claimed ${fmtDate(r.claimedAt)}.`);
      queryClient.invalidateQueries({ queryKey: ["soon-status"] });
    },
    onError: (e) => setSoonMsg(e.message),
  });
  const soon = soonQ.data;
  const active = tickets.filter((t) => t.status !== "refunded");

  return (
    <div>
      <div className="mt-4 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm font-bold">Where these live today</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          Doorlist is live on Tari, but a ticket only becomes a real
          ticket on Tari once the event is put on Tari and the ticket
          is bought through it. Until then, every ticket and
          collectible below is a Doorlist app record.
          Nothing below was granted for free: tickets come from buying,
          claiming or splitting, and proof of attendance comes only
          from a valid scan at a real door.
        </p>
      </div>

      <SectionTitle>Your ticket NFTs</SectionTitle>
      {active.length === 0 ? (
        <p className="dl-zoom rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
          No ticket NFTs yet. Buy, claim or split a ticket and it appears
          here as yours.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {active.map((t) => (
            <div
              key={t.id}
              className="h-full min-w-0 dl-zoom rounded-3xl p-4"
              style={{ background: "var(--plum)", color: "#f6f1e7" }}
            >
              <div
                className="flex h-12 w-12 items-center justify-center rounded-2xl text-xl"
                style={{
                  background:
                    "linear-gradient(140deg,#ff5a4e,#ffd166 55%,#c6f24e)",
                  color: "#14101f",
                }}
              >
                ◆
              </div>
              <p className="mt-2 text-sm leading-snug font-semibold">
                {t.eventTitle}
              </p>
              <p className="mt-1 text-xs" style={{ color: "var(--lav)" }}>
                {t.typeName} · {t.code}
              </p>
              <p className="mt-1 text-xs" style={{ color: "var(--lav)" }}>
                Holder {t.holderName}
              </p>
              <span className="mt-2 inline-block">
                <Chip tone={t.status === "checked_in" ? "lime" : "coral"}>
                  {t.status === "checked_in"
                    ? "Checked in"
                    : t.status === "resold"
                      ? "Resold"
                      : "Valid"}
                </Chip>
              </span>
            </div>
          ))}
        </div>
      )}

      <SectionTitle>Soon · Limited Edition</SectionTitle>
      <div
        className="dl-zoom overflow-hidden rounded-3xl"
        style={{ background: "var(--plum)", color: "#f6f1e7" }}
      >
        <div className="flex items-center gap-4 p-4">
          <span className="dl-soon-float block shrink-0">
            <span
              className="block overflow-hidden rounded-2xl ring-1 ring-white/25"
              style={{ width: 72, aspectRatio: "1157 / 1710" }}
            >
              <img
                src={SOON_IMG}
                alt="Soon, the Tari turtle, waving and holding a gold ticket that says GOLD TICKET"
                className="block h-full w-full object-cover"
                loading="lazy"
                decoding="async"
              />
            </span>
          </span>
          <div className="min-w-0">
            <p className="font-display text-lg leading-tight font-bold">
              One Soon for every ticket holder
            </p>
            <p className="mt-1 text-sm" style={{ color: "var(--lav)" }}>
              {soon?.claimed
                ? `Yours since ${soon.claimedAt ? fmtDate(soon.claimedAt) : ""}. One of ${soon.totalClaimed} claimed by holders so far.`
                : soon?.eligible
                  ? "You hold a ticket, so your Soon is ready. One each, and once it is gone it is gone."
                  : "Hold any real ticket under your name and your Soon unlocks here. One each."}
            </p>
            {soon && !soon.claimed && soon.eligible && (
              <button
                type="button"
                aria-label="Claim your limited edition Soon collectible"
                disabled={claimSoon.isPending}
                onClick={() => claimSoon.mutate()}
                className="dl-press mt-3 rounded-full px-4 py-2 text-sm font-bold"
                style={{ background: "var(--lime-bright)", color: "#14101f" }}
              >
                {claimSoon.isPending ? "Claiming…" : "Claim your Soon"}
              </button>
            )}
            {soon?.claimed && (
              <span className="mt-3 inline-block">
                <Chip tone="lime">Claimed · yours for good</Chip>
              </span>
            )}
          </div>
        </div>
        {soonMsg && (
          <p className="px-4 pb-4 text-sm font-medium" role="status">
            {soonMsg}
          </p>
        )}
      </div>

      <SectionTitle>Proof of attendance collectibles</SectionTitle>
      {collectibles.length === 0 ? (
        <p className="dl-zoom rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
          None yet. Get a ticket scanned at a real door and the collectible
          for that event is minted to the ticket on the spot. There is no
          other way to get one.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {collectibles.map((c) => (
              <div
                key={c.id}
                className="h-full min-w-0 dl-zoom rounded-3xl p-4 text-center"
                style={{ background: "var(--plum)", color: "#f6f1e7" }}
              >
                <div
                  className="mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl"
                  style={{
                    background:
                      "conic-gradient(from 200deg,#ff5a4e,#c6f24e,#7c5cff,#ff5a4e)",
                  }}
                >
                  ★
                </div>
                <p className="mt-2 text-sm leading-snug font-semibold">{c.name}</p>
                <p className="mt-1 text-xs" style={{ color: "var(--lav)" }}>
                  Minted at the door · {fmtDate(c.mintedAt)}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-[var(--dim)]">
            Each one is saved when a ticket is scanned at the door, and
            Soon quests in Play turn door scans into avatar frames.
          </p>
        </>
      )}
    </div>
  );
}

/* The DeFi hub inside Tickets: your price locked tickets with fiat
   alongside, the vault totals across every event, and the resale
   market where the face value cap is enforced by the server. Every
   number comes from real ticket rows. */
function DeFiTicketsView({
  tickets,
  profile,
}: {
  tickets: TicketT[];
  profile: ProfileT | null;
}) {
  const overviewQ = useQuery({
    queryKey: ["defi-overview"],
    queryFn: () => api.getDeFiOverview({}),
  });
  const marketQ = useQuery({
    queryKey: ["resale-market"],
    queryFn: () => api.listResaleMarket({}),
  });
  const queryClient = useQueryClient();
  const [listTicketId, setListTicketId] = useState<number | null>(null);
  const [listPrice, setListPrice] = useState("");
  const [msg, setMsg] = useState("");

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["resale-market"] });
    queryClient.invalidateQueries({ queryKey: ["defi-overview"] });
    queryClient.invalidateQueries({ queryKey: ["tickets"] });
  };
  const createListing = useMutation({
    mutationFn: async () =>
      await api.createResaleListing({
        ticketId: listTicketId ?? 0,
        priceTari: Number(listPrice),
      }),
    onSuccess: () => {
      setMsg("Listed. It sits on the market until it sells or you take it down.");
      setListPrice("");
      refresh();
    },
    onError: (e) => setMsg(e.message),
  });
  const buyListing = useMutation({
    mutationFn: async (listingId: number) =>
      await api.buyResaleListing({
        listingId,
        buyerName: profile?.displayName ?? "",
      }),
    onSuccess: (r) => {
      setMsg(`Bought. The ticket is yours now, with fresh door code ${r.code}. Find it under Tickets.`);
      refresh();
    },
    onError: (e) => setMsg(e.message),
  });
  const cancelListing = useMutation({
    mutationFn: async (listingId: number) =>
      await api.cancelResaleListing({ listingId }),
    onSuccess: () => {
      setMsg("Listing taken down. The ticket stays with its holder.");
      refresh();
    },
    onError: (e) => setMsg(e.message),
  });

  const active = tickets.filter((t) => t.status !== "refunded");
  const refunded = tickets.filter((t) => t.status === "refunded");
  const lockedTotal = active.reduce((s, t) => s + t.priceLockedTari, 0);
  const refundedTotal = refunded.reduce((s, t) => s + t.priceLockedTari, 0);
  const listings = marketQ.data?.listings ?? [];
  const openListings = listings.filter((l) => l.status === "open");
  const soldListings = listings.filter((l) => l.status === "sold");
  const listedTicketIds = new Set(openListings.map((l) => l.ticketId));
  const myListable = active.filter(
    (t) => t.status === "valid" && !listedTicketIds.has(t.id),
  );
  const chosen =
    myListable.find((t) => t.id === listTicketId) ?? myListable[0] ?? null;
  const totals = overviewQ.data?.totals;

  return (
    <div>
      <SectionTitle>Price lock, yours</SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm text-[var(--dim)]">
          The price of every ticket froze the moment it was bought, in
          TARI and in the fiat written beside it. Resale can never go
          above that frozen price, and refunds pay it back in full.
        </p>
        <p className="font-display mt-3 text-2xl font-bold">
          {fmtTari(lockedTotal)}{" "}
          <span className="text-base font-semibold text-[var(--dim)]">
            locked across {active.length}{" "}
            {active.length === 1 ? "ticket" : "tickets"}
          </span>
        </p>
        <div className="mt-3 space-y-1.5">
          {active.map((t) => (
            <p key={t.id} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm">
              <strong>{t.eventTitle}</strong> · {t.typeName} · locked at{" "}
              {fmtTari(t.priceLockedTari)}
              {t.fiatLocked && (
                <span className="text-[var(--dim)]"> (≈ {t.fiatLocked})</span>
              )}
              {t.discountTari > 0 && (
                <span style={{ color: "var(--lime-text)" }}>
                  {" "}
                  · wallet price, saved {fmtTari(t.discountTari)}
                </span>
              )}
            </p>
          ))}
          {active.length === 0 && (
            <p className="text-sm text-[var(--dim)]">No tickets yet, so nothing is locked.</p>
          )}
        </div>
      </div>

      <SectionTitle>Vaults across every event</SectionTitle>
      <div className="grid grid-cols-1 gap-3 min-[540px]:grid-cols-3">
        {[
          ["Taken in", totals ? fmtTari(totals.collectedTari) : "…"],
          ["Refunds paid back", totals ? fmtTari(totals.refundedTari) : "…"],
          ["Sitting in vaults", totals ? fmtTari(totals.inVaultTari) : "…"],
        ].map(([label, value]) => (
          <div
            key={label}
            className="min-w-0 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3"
          >
            <p className="text-xs font-semibold text-[var(--dim)]">{label}</p>
            <p className="font-display mt-1 text-base font-bold break-words sm:text-lg">{value}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-[var(--dim)]">
        Counted from real ticket rows only. Refunds come straight back out
        of the event vault, and what stays in is what the organiser and
        venue split at settle. Your refunded tickets: {refunded.length} (
        {fmtTari(refundedTotal)} paid back).
      </p>

      <SectionTitle>Resale market</SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm text-[var(--dim)]">
          Holders list tickets here at or under the price they paid. The
          cap is enforced by Doorlist itself, so a listing above the price
          paid can never go live.
        </p>

        {profile && myListable.length > 0 && (
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <select
              aria-label="Choose one of your tickets to list for resale"
              value={chosen?.id ?? ""}
              onChange={(e) => setListTicketId(Number(e.target.value))}
              className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            >
              {myListable.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.eventTitle} · {t.typeName} · paid {fmtTari(t.priceLockedTari)}
                </option>
              ))}
            </select>
            <input
              {...FIELDS.createResaleListing.priceTari}
              aria-label="Resale listing price in TARI"
              type="number"
              step="0.01"
              placeholder={chosen ? `At or under ${chosen.priceLockedTari}` : "Price"}
              value={listPrice}
              onChange={(e) => setListPrice(e.target.value)}
              className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            />
            <button
              type="button"
              aria-label="Put the chosen ticket on the resale market"
              disabled={createListing.isPending || !chosen}
              onClick={() => {
                if (!chosen) return;
                if (listPrice === "" || Number.isNaN(Number(listPrice))) {
                  setMsg("Add a listing price first. It must sit at or under the price paid.");
                  return;
                }
                createListing.mutate();
              }}
              className="dl-press rounded-full px-4 py-2 text-sm font-bold"
              style={{ background: "var(--plum)", color: "#f6f1e7" }}
            >
              List ticket
            </button>
          </div>
        )}
        {profile && myListable.length === 0 && active.length > 0 && (
          <p className="mt-3 text-sm text-[var(--dim)]">
            Every valid ticket you hold is already listed or no longer
            listable.
          </p>
        )}

        <div className="mt-4 space-y-2">
          {openListings.map((l) => {
            const mine =
              profile !== null &&
              l.sellerName.trim().toLowerCase() ===
                profile.displayName.trim().toLowerCase();
            return (
              <div
                key={l.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"
              >
                <div className="min-w-0 text-sm">
                  <p className="font-bold">
                    {l.eventTitle} · {l.typeName}
                  </p>
                  <p className="text-[var(--dim)]">
                    From {l.sellerName} · {fmtTari(l.priceTari)} · bought at{" "}
                    {fmtTari(l.faceValueTari)}
                    {l.fiatLocked && ` (≈ ${l.fiatLocked})`} ·{" "}
                    {fmtDate(l.eventStartsAt)}
                  </p>
                </div>
                {mine ? (
                  <button
                    type="button"
                    aria-label={`Take your ${l.eventTitle} listing down`}
                    disabled={cancelListing.isPending}
                    onClick={() => cancelListing.mutate(l.id)}
                    className="dl-press rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold"
                  >
                    Take down
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label={`Buy the ${l.eventTitle} ticket listed by ${l.sellerName}`}
                    disabled={buyListing.isPending || !profile}
                    onClick={() => buyListing.mutate(l.id)}
                    className="dl-press rounded-full px-3 py-1.5 text-xs font-bold"
                    style={{ background: "var(--lime-bright)", color: "#14101f" }}
                  >
                    Buy for {fmtTari(l.priceTari)}
                  </button>
                )}
              </div>
            );
          })}
          {openListings.length === 0 && (
            <p className="text-sm text-[var(--dim)]">
              Nothing is listed right now. When a holder lists a ticket, it
              lands here.
            </p>
          )}
          {soldListings.map((l) => (
            <p key={l.id} className="rounded-2xl px-3 py-2 text-sm text-[var(--dim)]">
              Sold · {l.eventTitle} · {l.typeName} · {l.sellerName} to{" "}
              {l.buyerName} · {fmtTari(l.priceTari)}
            </p>
          ))}
        </div>
        {msg && (
          <p className="mt-3 text-sm font-medium" role="status">
            {msg}
          </p>
        )}
      </div>
    </div>
  );
}

/* Play with Soon: the gaming layer. XP, streaks, quests and the
   leaderboard all come from real door check ins and nothing else, and
   finished quests unlock avatar frames. */
function PlayView() {
  const gameQ = useQuery({
    queryKey: ["game-progress"],
    queryFn: () => api.getGameProgress({}),
  });
  const queryClient = useQueryClient();
  const [msg, setMsg] = useState("");
  const claim = useMutation({
    mutationFn: async (questId: string) =>
      await api.claimQuestReward({ questId }),
    onSuccess: (r) => {
      setMsg(`Frame on: your avatar now wears the ${r.frame} frame. See it in your profile.`);
      queryClient.invalidateQueries({ queryKey: ["game-progress"] });
      queryClient.invalidateQueries({ queryKey: ["profile"] });
    },
    onError: (e) => setMsg(e.message),
  });
  const g = gameQ.data;

  return (
    <div>
      <div
        className="dl-zoom mt-4 overflow-hidden rounded-3xl"
        style={{ background: "var(--plum)", color: "#f6f1e7" }}
      >
        <div className="flex items-center gap-4 p-4">
          <span className="dl-soon-float block shrink-0">
            <span
              className="block overflow-hidden rounded-2xl ring-1 ring-white/25"
              style={{ width: 72, aspectRatio: "1157 / 1710" }}
            >
              <img
                src={SOON_IMG}
                alt="Soon, the Tari turtle, waving and holding a gold ticket that says GOLD TICKET"
                className="block h-full w-full object-cover"
                loading="lazy"
                decoding="async"
              />
            </span>
          </span>
          <div>
            <p className="font-display text-lg leading-tight font-bold">
              Soon keeps score at the door
            </p>
            <p className="mt-1 text-sm" style={{ color: "var(--lav)" }}>
              Every real door check in under your name earns 100 XP. No
              check in, no XP. There is no other way to earn it, and
              nothing here can be bought.
            </p>
          </div>
        </div>
        {g && (
          <div className="grid grid-cols-2 gap-2 px-4 pb-4 sm:grid-cols-4">
            {[
              ["XP", String(g.me.xp)],
              ["Check ins", String(g.me.checkIns)],
              ["Streak now", `${g.me.currentStreak}d`],
              ["Best streak", `${g.me.bestStreak}d`],
            ].map(([label, value]) => (
              <div
                key={label}
                className="min-w-0 rounded-2xl px-2 py-2 text-center"
                style={{ background: "rgba(255,255,255,0.08)" }}
              >
                <p className="text-[11px] font-semibold" style={{ color: "var(--lav)" }}>
                  {label}
                </p>
                <p className="font-display text-lg font-bold break-words">{value}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <SectionTitle>Soon style</SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm leading-relaxed text-[var(--dim)]">
          Soon, your door host, stands in the bottom left corner on
          every screen. He is the real portrait, transparent, waving
          and holding a gold ticket.
        </p>
        <div className="mt-3">
          <SoonStylePicker />
        </div>
      </div>

      <SectionTitle>Soon quests</SectionTitle>
      <div className="space-y-2">
        {(g?.quests ?? []).map((q) => (
          <div
            key={q.id}
            className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-display text-base font-bold">{q.title}</p>
              <Chip tone={q.claimed ? "lime" : q.done ? "coral" : "dim"}>
                Unlocks the {q.frame} frame
              </Chip>
            </div>
            <p className="mt-1 text-sm text-[var(--dim)]">{q.detail}</p>
            <div
              className="mt-3 h-2.5 overflow-hidden rounded-full"
              style={{ background: "var(--surface-2)" }}
              role="progressbar"
              aria-valuenow={q.progress}
              aria-valuemin={0}
              aria-valuemax={q.target}
              aria-label={`${q.title} progress`}
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.min(100, (q.progress / q.target) * 100)}%`,
                  background: "var(--lime-bright)",
                }}
              />
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">
                {q.progress} of {q.target}
              </p>
              {q.claimed ? (
                <span className="text-sm font-bold" style={{ color: "var(--lime-text)" }}>
                  Frame on
                </span>
              ) : q.done ? (
                <button
                  type="button"
                  aria-label={`Claim the ${q.frame} frame from the ${q.title} quest`}
                  disabled={claim.isPending}
                  onClick={() => claim.mutate(q.id)}
                  className="dl-press rounded-full px-4 py-2 text-sm font-bold"
                  style={{ background: "var(--lime-bright)", color: "#14101f" }}
                >
                  Put the {q.frame} frame on
                </button>
              ) : (
                <span className="text-sm text-[var(--dim)]">
                  Keep showing up at doors
                </span>
              )}
            </div>
          </div>
        ))}
        {gameQ.isPending && (
          <p className="text-sm text-[var(--dim)]">Reading your door record…</p>
        )}
      </div>
      {msg && (
        <p className="mt-3 text-sm font-medium" role="status">
          {msg}
        </p>
      )}

      <SectionTitle>Top holders by XP</SectionTitle>
      <div className="dl-empty">
        {(g?.leaderboard ?? []).length === 0 ? (
          <p className="text-sm text-[var(--dim)]">
            Nobody has been checked in yet, so the board is empty. The
            first real door scan in Doorlist puts the first name here.
          </p>
        ) : (
          <ol className="space-y-1.5">
            {(g?.leaderboard ?? []).map((row, i) => {
              const isMe =
                g !== undefined &&
                g.me.name !== "" &&
                row.name.trim().toLowerCase() ===
                  g.me.name.trim().toLowerCase();
              return (
                <li
                  key={`${row.name}-${i}`}
                  className="flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-sm"
                  style={{
                    background: isMe ? "var(--surface-2)" : "transparent",
                  }}
                >
                  <span>
                    <strong>
                      {i + 1}. {row.name}
                    </strong>
                    {isMe && <span className="text-[var(--dim)]"> (you)</span>}
                  </span>
                  <span className="text-[var(--dim)]">
                    {row.xp} XP · {row.checkIns}{" "}
                    {row.checkIns === 1 ? "check in" : "check ins"} · best
                    streak {row.bestStreak}d
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        <p className="mt-3 text-xs text-[var(--dim)]">
          Counted from the door record only: tickets marked checked in,
          grouped by the name on the ticket. Streaks count whole days in
          a row with at least one check in.
        </p>
      </div>
    </div>
  );
}

function TicketCard({ t }: { t: TicketT }) {
  const [flat, setFlat] = useState(false);
  const [resellPrice, setResellPrice] = useState("");
  const [resellName, setResellName] = useState("");
  const [msg, setMsg] = useState("");
  const refund = useMutation({
    mutationFn: async () => await api.refundTicket({ ticketId: t.id }),
    onSuccess: () => setMsg("Refunded in full to the original payment."),
    onError: (e) => setMsg(e.message),
  });
  const resell = useMutation({
    mutationFn: async () =>
      await api.resellTicket({
        ticketId: t.id,
        priceTari: Number(resellPrice),
        newHolderName: resellName.trim(),
      }),
    onSuccess: (r) =>
      setMsg(`Resold. The ticket now belongs to ${resellName.trim()} with new door code ${r.code}.`),
    onError: (e) => setMsg(e.message),
  });

  const statusTone =
    t.status === "checked_in"
      ? "lime"
      : t.status === "resold"
        ? "plum"
        : "coral";

  return (
    <div>
      <div
        className={`tilt-3d mx-auto flex w-full max-w-md flex-col overflow-hidden rounded-3xl shadow-xl min-[560px]:flex-row ${
          flat ? "tilt-3d-flat" : ""
        }`}
        style={{ background: "var(--plum)", color: "#f6f1e7" }}
      >
        <button
          type="button"
          aria-label={`Ticket for ${t.eventTitle}. Tap to ${flat ? "tilt" : "flatten"}`}
          onClick={() => setFlat((f) => !f)}
          className="min-w-0 flex-1 p-4 text-left"
        >
          <p className="text-xs font-semibold tracking-wide" style={{ color: "var(--lav)" }}>
            DOORLIST · {t.typeName.toUpperCase()} · {t.source.toUpperCase()}
          </p>
          <p className="font-display mt-1 text-xl leading-tight font-bold">
            {t.eventTitle}
          </p>
          <p className="mt-1 text-sm" style={{ color: "var(--lav)" }}>
            {fmtDate(t.eventStartsAt)} · {fmtTime(t.eventStartsAt)} · {t.venueName}
          </p>
          <p className="mt-3 text-sm">
            Holder: <strong>{t.holderName}</strong>
          </p>
          <p className="dl-num text-sm">
            Locked at purchase: <strong>{fmtTari(t.priceLockedTari)}</strong>
            {t.fiatLocked && (
              <span style={{ color: "var(--lav)" }}> (≈ {t.fiatLocked})</span>
            )}
          </p>
          {t.discountTari > 0 && (
            <p className="text-sm" style={{ color: "var(--lime-bright)" }}>
              Wallet discount: you saved {fmtTari(t.discountTari)} (25% off,
              paid with your Tari wallet)
            </p>
          )}
          {t.txId && (
            <p className="text-sm break-all" style={{ color: "var(--lav)" }}>
              Paid on chain · tx {t.txId.slice(0, 18)}…
              {t.network ? ` · ${t.network}` : ""}
            </p>
          )}
          {t.status === "resold" && t.resalePrice !== null && (
            <p className="text-sm" style={{ color: "var(--lav)" }}>
              Resold at {fmtTari(t.resalePrice)}, at or under the price it
              was bought for
            </p>
          )}
          <span className="mt-3 inline-block">
            <Chip tone={statusTone as "lime" | "plum" | "coral"}>
              {t.status === "checked_in"
                ? "Checked in ✓"
                : t.status === "resold"
                  ? "Resold"
                  : "Valid. Show at the door"}
            </Chip>
          </span>
          {t.hasCollectible && (
            <p className="mt-2 text-xs" style={{ color: "var(--lime-bright)" }}>
              ★ Proof of attendance collectible minted
            </p>
          )}
        </button>
        <div className="ticket-perf hidden shrink-0 min-[560px]:block" aria-hidden="true" />
        <div className="flex flex-row items-center justify-center gap-3 border-t border-white/10 p-3 min-[560px]:flex-col min-[560px]:gap-1 min-[560px]:border-t-0">
          <QrPattern code={t.code} size={104} />
          <p className="text-[11px] font-bold tracking-widest">{t.code}</p>
        </div>
      </div>

      {t.status === "valid" && (
        <div className="mx-auto mt-2 max-w-md">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-label={`Refund ticket ${t.code}`}
              disabled={refund.isPending}
              onClick={() => refund.mutate()}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold"
            >
              Refund in full
            </button>
            <details className="min-w-0 flex-1">
              <summary className="flex min-h-9 cursor-pointer items-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-bold">
                Resell (≤ face value)
              </summary>
              <div className="mt-2 flex flex-col gap-2 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:flex-row">
                <input
                  {...FIELDS.resellTicket.priceTari}
                  aria-label="Resale price in TARI"
                  type="number"
                  step="0.01"
                  placeholder={`Max ${t.priceLockedTari}`}
                  value={resellPrice}
                  onChange={(e) => setResellPrice(e.target.value)}
                  className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
                />
                <input
                  {...FIELDS.resellTicket.newHolderName}
                  aria-label="New holder name for the resale"
                  placeholder="New holder name"
                  value={resellName}
                  onChange={(e) => setResellName(e.target.value)}
                  className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  aria-label={`Confirm resale of ticket ${t.code}`}
                  disabled={resell.isPending}
                  onClick={() => {
                    if (!resellName.trim()) {
                      setMsg("Add the new holder's name first.");
                      return;
                    }
                    if (resellPrice === "" || Number.isNaN(Number(resellPrice))) {
                      setMsg("Add a resale price. It must be at or below face value.");
                      return;
                    }
                    resell.mutate();
                  }}
                  className="rounded-full px-4 py-2 text-sm font-bold"
                  style={{ background: "var(--plum)", color: "#f6f1e7" }}
                >
                  Resell
                </button>
              </div>
            </details>
          </div>
          {msg && <p className="mt-2 text-sm font-medium">{msg}</p>}
        </div>
      )}
      {t.status !== "valid" && msg && (
        <p className="mx-auto mt-2 max-w-md text-sm font-medium">{msg}</p>
      )}
    </div>
  );
}

/* ---------------- Map & 3D directions ---------------- */

function MapTab({
  events,
  profile,
  friends,
  selectedId,
  onSelect,
  onOpenEvent,
}: {
  events: EventT[];
  profile: ProfileT | null;
  friends: FriendT[];
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  onOpenEvent: (id: number) => void;
}) {
  const rowsRef = useRef<(HTMLElement | null)[]>([]);
  const withCoords = events.filter((e) => e.lat !== null && e.lng !== null);
  const places: PlaceRef[] = useMemo(
    () => withCoords.map((e) => placeOf(e)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [withCoords.map((e) => e.id).join(",")],
  );
  const selected =
    events.find((e) => e.id === selectedId) ?? withCoords[0] ?? events[0] ?? null;
  const [beacon, setBeacon] = useState(false);
  const goingQ = useQuery({
    queryKey: ["going", selected?.id ?? 0],
    queryFn: () => api.listGoing({ eventId: selected?.id ?? 0 }),
    enabled: selected !== null,
  });
  const goingNames = (goingQ.data?.going ?? []).map((g) => g.name);
  const goingFriends = friends.filter(
    (f) => goingNames.includes(f.name) && f.showOnMap,
  );

  const steps: { title: string; body: string }[] = selected
    ? [
        {
          title: `Head to ${selected.venueName}`,
          body:
            [selected.address, selected.locality].filter(Boolean).join(", ") ||
            "Use the directions link for the organiser's address.",
        },
        {
          title: selected.entrance
            ? `Entrance: ${selected.entrance}`
            : "Entrance: main door",
          body: "Have your ticket QR open before you reach the door; scans work from the Tickets tab.",
        },
        {
          title: selected.zone
            ? `Inside: ${selected.zone}`
            : "Inside: follow the organiser's signs",
          body: "Checking in mints your proof of attendance collectible on the spot.",
        },
        {
          title: "Meet your people",
          body:
            goingNames.length > 0
              ? `Going together: ${goingNames.join(", ")}. Friends only appear on the map when they opted in.`
              : "Mark Going Together on the event to coordinate a meet point here.",
        },
      ]
    : [];

  return (
    <div>
      <h2 className="font-display mt-2 text-2xl font-bold">Map &amp; way there</h2>
      <p className="text-sm text-[var(--dim)]">
        Pins are the venues your events carry coordinates for. Friends appear
        only when they opted in to map sharing, never by default.
      </p>

      {events.length === 0 && (
        <div className="dl-empty mt-5 text-center text-sm text-[var(--dim)]">
          No events yet, so no pins. Create an event with a venue and it
          shows up here.
        </div>
      )}

      {withCoords.length > 0 && (
        <div className="mt-4">
          <VenueMap places={places} rowsRef={rowsRef} height={300} />
        </div>
      )}

      <div className="mt-4 space-y-2">
        {events.map((ev, i) => {
          const place = placeOf(ev);
          const sUrl = mapsSearchUrl(place);
          const hasPin = ev.lat !== null && ev.lng !== null;
          const pinIndex = withCoords.findIndex((e) => e.id === ev.id);
          return (
            <div
              key={ev.id}
              ref={(el) => {
                if (hasPin && pinIndex >= 0) rowsRef.current[pinIndex] = el;
              }}
              className="flex items-center gap-3 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3"
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                style={{
                  background: hasPin ? "var(--accent)" : "var(--surface-2)",
                  color: hasPin ? "#fff" : "var(--dim)",
                }}
                aria-hidden="true"
              >
                {hasPin ? pinIndex + 1 : "•"}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{ev.title}</p>
                <p className="truncate text-xs text-[var(--dim)]">
                  {ev.venueName}
                  {ev.locality ? `, ${ev.locality}` : ""} · {fmtDate(ev.startsAt)}
                  {!hasPin && " · no pin, address only"}
                </p>
              </div>
              <button
                type="button"
                aria-label={`Show 3D directions for ${ev.title}`}
                onClick={() => onSelect(ev.id)}
                className="shrink-0 rounded-full px-2.5 py-1.5 text-[11px] font-bold whitespace-nowrap sm:px-3 sm:text-xs"
                style={{ background: "var(--plum)", color: "#f6f1e7" }}
              >
                3D route
              </button>
              {sUrl && (
                <a
                  href={sUrl}
                  target="_blank"
                  rel="noopener"
                  aria-label={`Open ${ev.venueName} in maps`}
                  className="shrink-0 rounded-full border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-bold whitespace-nowrap sm:px-3 sm:text-xs"
                >
                  Maps
                </a>
              )}
              <span className="hidden">{i}</span>
            </div>
          );
        })}
      </div>

      {selected && (
        <>
          <SectionTitle>3D directions: {selected.title}</SectionTitle>
          <div className="stage-3d">
            <div className="tilt-3d space-y-3">
              {steps.map((s, i) => (
                <div
                  key={s.title}
                  className="rounded-3xl p-4 shadow-lg"
                  style={{
                    background: i === 0 ? "var(--plum)" : "var(--surface)",
                    color: i === 0 ? "#f6f1e7" : "var(--text)",
                    transform: `translateZ(${30 - i * 8}px)`,
                    border: "1px solid var(--border)",
                  }}
                >
                  <p className="font-display text-base font-bold">
                    <span
                      className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full text-xs"
                      style={{ background: "var(--lime-bright)", color: "#14101f" }}
                    >
                      {i + 1}
                    </span>
                    {s.title}
                  </p>
                  <p
                    className="mt-1 text-sm"
                    style={{ color: i === 0 ? "var(--lav)" : "var(--dim)" }}
                  >
                    {s.body}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  aria-label="Turn on your Meet Me beacon for friends going to this event"
                  checked={beacon}
                  onChange={(e) => setBeacon(e.target.checked)}
                  className="h-5 w-5"
                />
                Meet Me beacon
              </label>
              {beacon && (
                <Chip tone="lime">
                  Beacon on. Friends going to this event can find your pin
                  {profile?.showOnMap
                    ? ""
                    : " (turn on “show on map” in your profile to publish it)"}
                </Chip>
              )}
            </div>
            {goingFriends.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-sm text-[var(--dim)]">Friends sharing here:</span>
                {goingFriends.map((f) => (
                  <span key={f.id} className="flex items-center gap-1.5 text-sm font-semibold">
                    <Avatar name={f.name} style={f.avatarStyle} hue={f.avatarHue} size={26} going imageUrl={f.avatarImageUrl} />
                    {f.name}
                  </span>
                ))}
              </div>
            )}
            <p className="mt-2 text-xs text-[var(--dim)]">
              These steps and your ticket QR are saved on this phone and
              work with no signal. Live directions open in your maps app.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {(() => {
                const d = mapsDirectionsUrl(placeOf(selected), {
                  travelmode: "walking",
                });
                return d ? (
                  <a
                    href={d}
                    target="_blank"
                    rel="noopener"
                    className="rounded-full px-4 py-2 text-sm font-bold"
                    style={{ background: "var(--accent)", color: "#fff" }}
                  >
                    Start directions
                  </a>
                ) : null;
              })()}
              <button
                type="button"
                aria-label={`Open the full event page for ${selected.title}`}
                onClick={() => onOpenEvent(selected.id)}
                className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
              >
                Event page
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------- Friends ---------------- */

function FriendsTab({
  profile,
  friends,
  events,
  tickets,
  onEditProfile,
  onOpenEvent,
}: {
  profile: ProfileT | null;
  friends: FriendT[];
  events: EventT[];
  tickets: TicketT[];
  onEditProfile: () => void;
  onOpenEvent: (id: number) => void;
}) {
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [style, setStyle] = useState<AvatarStyle>("m-classic");
  const [friendGender, setFriendGender] = useState<AvatarGender>("male");
  const pickFriendGender = (g: AvatarGender) => {
    setFriendGender(g);
    if (style !== "upload" && avatarGenderOf(style) !== g) {
      setStyle(AVATAR_LOOKS[g][0]?.key ?? "m-classic");
    }
  };
  const [hue, setHue] = useState(190);
  const [friendPhoto, setFriendPhoto] = useState<{
    dataBase64: string;
    mimeType: string;
    previewUrl: string;
  } | null>(null);
  const [asRequest, setAsRequest] = useState(false);
  const [friendError, setFriendError] = useState("");

  const addFriend = useMutation({
    mutationFn: async () =>
      await api.addFriend({
        name: name.trim(),
        handle: handle.trim(),
        avatarStyle: style,
        avatarGender: friendGender,
        avatarHue: hue,
        status: asRequest ? "requested" : "friend",
        showOnMap: false,
        avatarImageDataBase64: friendPhoto?.dataBase64 ?? "",
        avatarImageMimeType: friendPhoto?.mimeType ?? "",
      }),
    onSuccess: () => {
      setName("");
      setHandle("");
      setFriendPhoto(null);
      setFriendError("");
    },
    onError: (e) => setFriendError(e.message),
  });
  const updateFriend = useMutation({
    mutationFn: async (args: {
      friendId: number;
      action: "accept" | "remove" | "toggle_map";
    }) => await api.updateFriend(args),
    onError: () => {},
  });

  const requests = friends.filter((f) => f.status === "requested");
  const mates = friends.filter((f) => f.status === "friend");
  const chatEvents = events.filter((ev) => {
    if (!profile) return false;
    const organiser =
      ev.organiserName.trim().toLowerCase() ===
      profile.displayName.trim().toLowerCase();
    const holds = tickets.some(
      (t) =>
        t.eventId === ev.id &&
        t.status !== "refunded" &&
        t.holderName.trim().toLowerCase() ===
          profile.displayName.trim().toLowerCase(),
    );
    return organiser || holds;
  });

  return (
    <div>
      <h2 className="font-display mt-2 text-2xl font-bold">Friends</h2>
      <p className="text-sm text-[var(--dim)]">
        The people you go to events with, your event chats, and everyone
        else on Doorlist. Friends see your display name and avatar,
        nothing more.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        {profile ? (
          <>
            <Avatar
              name={profile.displayName}
              style={profile.avatarStyle}
              hue={profile.avatarHue}
              frame={profile.frame}
              size={52}
              imageUrl={profile.avatarImageUrl}
            />
            <div className="min-w-0 flex-1">
              <p className="font-display truncate text-lg font-semibold">
                {profile.displayName}
              </p>
              <p className="truncate text-sm text-[var(--dim)]">
                {profile.handle ? `@${profile.handle}` : "No handle yet"} ·{" "}
                {profile.avatarGender === "female" ? "Female" : "Male"} ·{" "}
                {AVATAR_STYLE_LABEL[profile.avatarStyle] ?? profile.avatarStyle} avatar ·{" "}
                {profile.showOnMap ? "visible on maps" : "hidden on maps"}
              </p>
            </div>
          </>
        ) : (
          <p className="flex-1 text-sm text-[var(--dim)]">
            No profile yet. Your avatar is how friends and chats see you.
          </p>
        )}
        <button
          type="button"
          aria-label="Edit your profile and avatar"
          onClick={onEditProfile}
          className="shrink-0 rounded-full px-4 py-2 text-sm font-bold whitespace-nowrap"
          style={{ background: "var(--plum)", color: "#f6f1e7" }}
        >
          {profile ? "Avatar studio" : "Set up"}
        </button>
      </div>

      <SectionTitle>Add a friend</SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex items-center gap-3">
          <Avatar name={name || "?"} style={style} hue={hue} size={48} previewUrl={friendPhoto?.previewUrl ?? ""} />
          <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
            <input
              {...FIELDS.addFriend.name}
              aria-label="Friend's display name"
              placeholder="Display name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            />
            <input
              {...FIELDS.addFriend.handle}
              aria-label="Friend's handle"
              placeholder="handle (no @ needed)"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <select
            aria-label="Friend's avatar, male or female"
            value={friendGender}
            onChange={(e) => pickFriendGender(e.target.value as AvatarGender)}
            className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
          >
            <option value="male">Male</option>
            <option value="female">Female</option>
          </select>
          <select
            aria-label="Friend's avatar style"
            value={style}
            onChange={(e) => setStyle(e.target.value as AvatarStyle)}
            className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
          >
            {AVATAR_LOOKS[friendGender].map((look) => (
              <option key={look.key} value={look.key}>
                {look.label}
              </option>
            ))}
          </select>
          {style !== "upload" && (
          <label className="flex items-center gap-2 text-sm">
            Colour
            <input
              aria-label="Friend's avatar colour"
              type="range"
              min={0}
              max={360}
              value={hue}
              onChange={(e) => setHue(Number(e.target.value))}
            />
          </label>
          )}
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              aria-label="Record this as an incoming friend request instead"
              checked={asRequest}
              onChange={(e) => setAsRequest(e.target.checked)}
              className="h-4 w-4"
            />
            It&apos;s a request to accept
          </label>
          <button
            type="button"
            aria-label="Add this friend"
            disabled={addFriend.isPending}
            onClick={() => {
              if (!name.trim()) {
                setFriendError("A friend needs at least a display name.");
                return;
              }
              if (style === "upload" && !friendPhoto) {
                setFriendError("Pick a photo for this friend first, or choose a drawn look instead.");
                return;
              }
              addFriend.mutate();
            }}
            className="rounded-full px-4 py-2 text-sm font-bold"
            style={{ background: "var(--accent)", color: "#fff" }}
          >
            {addFriend.isPending ? "Adding…" : "Add friend"}
          </button>
        </div>
        {style === "upload" && (
          <UploadPhotoField
            previewUrl={friendPhoto?.previewUrl ?? ""}
            savedUrl=""
            onPhoto={setFriendPhoto}
          />
        )}
        <p className="mt-2 text-xs text-[var(--dim)]">
          Add people by the name and handle they use on Doorlist. Either
          side can remove the other at any time.
        </p>
        {friendError && <p className="mt-1 text-sm font-medium text-[var(--accent-text)]">{friendError}</p>}
      </div>

      {requests.length > 0 && (
        <>
          <SectionTitle>Requests</SectionTitle>
          <div className="space-y-2">
            {requests.map((f) => (
              <div
                key={f.id}
                className="flex flex-wrap items-center gap-3 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3"
              >
                <Avatar name={f.name} style={f.avatarStyle} hue={f.avatarHue} size={40} imageUrl={f.avatarImageUrl} />
                <p className="min-w-32 flex-1 truncate text-sm font-semibold">
                  {f.name}
                  {f.handle && <span className="text-[var(--dim)]"> @{f.handle}</span>}
                </p>
                <button
                  type="button"
                  aria-label={`Accept ${f.name}'s friend request`}
                  onClick={() => updateFriend.mutate({ friendId: f.id, action: "accept" })}
                  className="rounded-full px-3 py-1.5 text-xs font-bold"
                  style={{ background: "var(--lime-bright)", color: "#14101f" }}
                >
                  Accept
                </button>
                <button
                  type="button"
                  aria-label={`Decline ${f.name}'s friend request`}
                  onClick={() => updateFriend.mutate({ friendId: f.id, action: "remove" })}
                  className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold"
                >
                  Decline
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      <SectionTitle>Your people ({mates.length})</SectionTitle>
      {mates.length === 0 && (
        <div className="dl-empty text-center text-sm text-[var(--dim)]">
          No friends yet. Add the people you go to events with, then you can
          mark who is going together, split ticket orders and chat on each
          event.
        </div>
      )}
      <div className="space-y-2">
        {mates.map((f) => (
          <div
            key={f.id}
            className="flex flex-wrap items-center gap-3 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3"
          >
            <Avatar name={f.name} style={f.avatarStyle} hue={f.avatarHue} size={40} imageUrl={f.avatarImageUrl} />
            <div className="min-w-32 flex-1">
              <p className="truncate text-sm font-semibold">{f.name}</p>
              <p className="truncate text-xs text-[var(--dim)]">
                {f.handle ? `@${f.handle}` : "no handle"} · {f.avatarGender === "female" ? "Female" : "Male"} · {AVATAR_STYLE_LABEL[f.avatarStyle] ?? f.avatarStyle}
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold">
              <input
                type="checkbox"
                aria-label={`Show ${f.name} on the map`}
                checked={f.showOnMap}
                onChange={() => updateFriend.mutate({ friendId: f.id, action: "toggle_map" })}
                className="h-4 w-4"
              />
              On map
            </label>
            <button
              type="button"
              aria-label={`Remove ${f.name} from friends`}
              onClick={() => updateFriend.mutate({ friendId: f.id, action: "remove" })}
              className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold"
            >
              Remove
            </button>
          </div>
        ))}
      </div>

      <MembersSection />
      <SectionTitle>Your event chats</SectionTitle>
      {chatEvents.length === 0 && (
        <p className="text-sm text-[var(--dim)]">
          Chats open on events you organise or hold a ticket for. None yet.
        </p>
      )}
      <div className="space-y-2">
        {chatEvents.map((ev) => (
          <button
            key={ev.id}
            type="button"
            aria-label={`Open the group chat for ${ev.title}`}
            onClick={() => onOpenEvent(ev.id)}
            className="flex w-full items-center gap-3 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3 text-left"
          >
            <img
              src={COVERS[ev.cover]}
              alt=""
              className="h-11 w-11 shrink-0 rounded-2xl object-cover"
              loading="lazy"
              decoding="async"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold">{ev.title}</span>
              <span className="block truncate text-xs text-[var(--dim)]">
                Group chat · holders + organiser · {fmtDate(ev.startsAt)}
              </span>
            </span>
            <span aria-hidden="true">→</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function MembersSection(){
  const q=useQuery({queryKey:["members"],queryFn:()=>api.listMembers({})});
  const members=q.data?.members??[];
  return (<><SectionTitle>Doorlist members {q.data?`(${q.data.count})`:""}</SectionTitle>
  <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
    <p className="text-sm text-[var(--dim)]">Accounts appear here as people sign up.</p>
    {members.length===0 && <p className="mt-2 text-sm text-[var(--dim)]">No other members yet. As people join Doorlist they appear here.</p>}
    <div className="mt-3 space-y-2">{members.map(m=>(<div key={m.id} className="flex items-center gap-3"><Avatar name={m.displayName} style={m.avatarStyle} hue={m.avatarHue} size={36} imageUrl={m.avatarImageUrl}/><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{m.displayName}</p><p className="truncate text-xs text-[var(--dim)]">@{m.handle} · joined {fmtDate(m.createdAt)}</p></div></div>))}</div>
  </div></>);
}

/* ---------------- Tari chain ---------------- */

type WalletConn = { walletAddress: string; network: string };

type TariWindow = {
  request: (args: { method: string; params?: unknown }) => Promise<unknown>;
  isAvailable?: boolean;
  isEmbedded?: boolean;
  transport?: string | null;
  info?: { name?: string };
  on?: (event: string, fn: () => void) => void;
};

type TariGlobals = {
  tari?: TariWindow;
  tariUniverse?: TariWindow;
  tariProviders?: TariWindow[];
  TARI_WALLETCONNECT?: unknown;
};

/** Reads the wallet provider from every place it can legitimately
    live. window.tari is the usual home, but the Tari connector
    documents window.tariUniverse and window.tariProviders as always
    populated fallbacks for the case where window.tari itself cannot
    be claimed (an extension may have defined it non writable first).
    Reading only window.tari is how a present wallet gets reported as
    missing, so all three are checked, in that order. */
function getTariProvider(): TariWindow | null {
  const w = window as unknown as TariGlobals;
  if (w.tari) return w.tari;
  if (w.tariUniverse) return w.tariUniverse;
  const list = w.tariProviders;
  if (Array.isArray(list) && list[0]) return list[0];
  return null;
}

/** The wallet provider can arrive a moment after the page: the Sapient
    extension injects it and the Tari connector script loads deferred.
    The connector announces itself with a tari#initialized event, so
    detection waits for that event or a short poll before concluding
    anything. Concluding too early is how web apps wrongly report no
    wallet. */
function waitForTariProvider(timeoutMs = 3000): Promise<TariWindow | null> {
  const existing = getTariProvider();
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.removeEventListener("tari#initialized", finish);
      resolve(getTariProvider());
    };
    window.addEventListener("tari#initialized", finish);
    const poll = window.setInterval(() => {
      if (getTariProvider()) {
        window.clearInterval(poll);
        finish();
      }
    }, 120);
    window.setTimeout(() => {
      window.clearInterval(poll);
      finish();
    }, timeoutMs);
  });
}

const TARI_CONNECTOR_SRC = "https://universe.tari.mw/tari-connector.js";
let tariConnectorLoad: Promise<TariWindow | null> | null = null;

/** Makes sure the Tari connector bridge is actually on the page, and
    loads it on demand when it is not. index.html loads the connector
    deferred as a first attempt, but a single deferred load is fragile:
    a slow network, a blocked request or a browser that drops it
    leaves window.tari empty forever, and every Connect wallet tap
    then fails with "no wallet found" even though Sapient is ready on
    the phone. That dead tap is the bug this fixes. When the member
    taps Connect wallet, this loads the connector there and then
    (setting the WalletConnect opt in first, exactly as the
    connector's own header requires) and waits for it to announce
    itself before the handshake starts. */
function ensureTariConnector(): Promise<TariWindow | null> {
  const existing = getTariProvider();
  if (existing) return Promise.resolve(existing);
  if (tariConnectorLoad) return tariConnectorLoad;
  tariConnectorLoad = (async () => {
    const waited = await waitForTariProvider(2500);
    if (waited) return waited;
    const w = window as unknown as TariGlobals;
    if (!w.TARI_WALLETCONNECT) {
      w.TARI_WALLETCONNECT = { network: "mainnet" };
    }
    const loaded = await new Promise<boolean>((resolve) => {
      const s = document.createElement("script");
      s.src = TARI_CONNECTOR_SRC;
      s.async = true;
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
      window.setTimeout(() => resolve(getTariProvider() != null), 12000);
    });
    if (!loaded && !getTariProvider()) {
      tariConnectorLoad = null;
      return null;
    }
    const provider = await waitForTariProvider(10000);
    if (!provider) {
      // Leave no poisoned cache behind: the next tap tries again.
      tariConnectorLoad = null;
    }
    return provider;
  })();
  return tariConnectorLoad;
}

/** How Sapient reaches this page, in the connector's own terms:
    "extension" when the Sapient extension owns the provider in this
    browser, "embedded" inside Tari Universe, "walletconnect" when
    the connector stands ready to pair with Sapient on a phone. */
export type TariTransport = "extension" | "embedded" | "walletconnect" | "unknown";

export type TariDetection =
  | { state: "connected"; transport: TariTransport; accounts: string[] }
  | { state: "available"; transport: TariTransport }
  | { state: "pairing"; transport: TariTransport }
  | { state: "none"; transport: TariTransport };

function transportOf(p: TariWindow): TariTransport {
  if (p.transport === "walletconnect") return "walletconnect";
  if (p.transport === "embedded" || p.isEmbedded) return "embedded";
  if (p.transport) return "unknown";
  return "extension";
}

/** Detect a Tari wallet the way the official integration docs say:
    read window.tari, branch on its transport and capabilities, and
    use tari_getAccounts, which never prompts, to learn whether an
    account is already shared. Detection never calls anything that
    could open an approval or a pairing screen on its own. On the
    WalletConnect transport the first real call is what opens the
    pairing screen, so detection reports "pairing" and leaves that
    first call to the member's own tap on Connect. */
async function detectTariWallet(): Promise<TariDetection> {
  const p = await waitForTariProvider();
  if (!p || p.isAvailable === false) return { state: "none", transport: "unknown" };
  const transport = transportOf(p);
  if (transport === "walletconnect") return { state: "pairing", transport };
  try {
    const acc = (await p.request({ method: "tari_getAccounts" })) as string[];
    if (Array.isArray(acc) && acc.length > 0) {
      return { state: "connected", transport, accounts: acc };
    }
  } catch {
    // A provider that cannot answer a silent read is treated as
    // present but not yet connected; Connect will surface the truth.
  }
  return { state: "available", transport };
}

/** Wallet failures in plain words. Code 4001 is the member closing
    the approval, which is a choice, not an error. */
function walletErrorText(e: unknown, what: "connect" | "pay"): string {
  const err = e as { code?: number; message?: string } | null;
  const raw = err?.message ?? (e instanceof Error ? e.message : "");
  if (err?.code === 4001 || raw.includes("User rejected")) {
    return what === "pay"
      ? "You closed Sapient without approving, so nothing was paid. Your ticket is not booked yet."
      : "You closed Sapient without approving, so nothing was linked. Tap Connect and approve in Sapient to finish.";
  }
  if (raw.includes("No Tari wallet found") || raw.includes("Tari wallet unavailable")) {
    return "No Tari wallet could reach this page. On a computer, install the free Sapient extension. On a phone, Sapient opens when you tap Connect.";
  }
  // Security fix chain 2026-11-29 (C1/C2): the wallet could not prove
  // it owns the address — it did not sign, it signed with another
  // address, or the server refused the proof. Nothing was linked and
  // nothing was signed in. PIN sign-in still works.
  if (
    raw.includes("ownership proof") ||
    raw.includes("wallet proof") ||
    raw.includes("does not match a challenge") ||
    raw.includes("signWalletOwnershipChallenge") ||
    raw.includes("different address than the one it shared")
  ) {
    return "Sapient could not prove this wallet is yours, so nothing was linked and nothing was signed in. Your account and tickets are unchanged. Sign in with your user tag and PIN instead, or tap Connect again and approve the proof inside Sapient.";
  }
  if (raw.includes("did not share an account")) {
    return "Sapient did not share an account. Tap Connect again and approve the request inside Sapient when it opens.";
  }
  // Raw engine errors from inside the wallet bridge (a TypeError
  // about reading or setting a property on undefined, the class the
  // broken storage in sandboxed frames used to cause) are never
  // shown to a member as they stand: they say nothing about what to
  // do next. index.html now stands in for the broken storage so
  // this should not fire, but if a bridge internal ever breaks
  // again the member still gets plain words and a way forward.
  if (
    raw.includes("Cannot read properties") ||
    raw.includes("Cannot set properties") ||
    raw.includes("__tariConnectorWC")
  ) {
    return what === "pay"
      ? "The wallet bridge could not start in this browser, so nothing was paid. Your ticket is not booked yet. Open Doorlist in your phone's browser and pay there."
      : "The wallet bridge could not start in this browser, so nothing was linked. Open Doorlist in your phone's browser and tap Connect there.";
  }
  return raw || "The wallet did not answer. Nothing was changed. Try again in a moment.";
}

/** The one real connection flow, used by every Connect wallet button
    in the app. It first makes sure the Tari connector bridge is on
    the page (ensureTariConnector loads it on demand when the deferred
    load in index.html did not land, instead of giving up after a
    short wait), then runs the official window.tari handshake:
    tari_requestAccounts asks the wallet to share an account (Sapient
    opens its approval; over WalletConnect the pairing screen or the
    Open Sapient button appears first), then tari_getWalletAddress
    reads the otl_ wallet address. The network read is best effort:
    a wallet that has just approved the connection must not have the
    whole connect thrown away because one extra read failed, so a
    failed tari_getNetwork falls back to the mainnet the WalletConnect
    pairing was opened with. Nothing is treated as connected until
    the wallet itself has shared an account and an address. */
async function connectSapientWallet(): Promise<WalletConn> {
  const p = await ensureTariConnector();
  if (!p || p.isAvailable === false) {
    throw new Error(
      "No Tari wallet found in this browser. Install Sapient or open Doorlist inside Tari Universe, then try again.",
    );
  }
  const acc = (await withTimeout(
    p.request({ method: "tari_requestAccounts" }),
    120000,
    "The wallet did not answer in 2 minutes, so nothing was connected. Try again in a moment.",
  )) as string[];
  if (!Array.isArray(acc) || acc.length === 0) {
    throw new Error(
      "The wallet did not share an account. Approve the connection in Sapient and try again.",
    );
  }
  let addr = "";
  try {
    const a = (await withTimeout(
      p.request({ method: "tari_getWalletAddress" }),
      30000,
      "The wallet did not answer in time, so nothing was connected. Try again in a moment.",
    )) as string;
    if (typeof a === "string") addr = a;
  } catch {
    // Fall through to the shared account below: some transports
    // answer the address read only after a beat, and the account the
    // wallet just shared is the same identity when it is an otl_
    // wallet address.
  }
  if (!addr) {
    const shared = acc.find((x) => typeof x === "string" && x.startsWith("otl_"));
    if (shared) addr = shared;
  }
  if (!addr) {
    throw new Error("The wallet did not return a wallet address.");
  }
  let network = "mainnet";
  try {
    const nw = (await withTimeout(
      p.request({ method: "tari_getNetwork" }),
      30000,
      "The wallet did not answer in time.",
    )) as string;
    if (typeof nw === "string" && nw) network = nw;
  } catch {
    // Best effort only, see the note above: the connection the
    // member just approved in Sapient stands without it.
  }
  return {
    walletAddress: addr,
    network,
  };
}

/** Asks the wallet to prove it owns its address, for the server.
    Security fix chain 2026-11-29 (C1/C2): a bare wallet address used
    to be enough to sign in as anyone or link any address. Now the
    server issues a one-time challenge (requestWalletChallenge) and
    Sapient signs it with the wallet's key
    (tari_signWalletOwnershipChallenge); the signature goes back with
    the sign-in / sign-up / link call and the server verifies it
    before anything is linked or signed in. A wallet that cannot sign
    — an old Sapient, or an account the wallet only relays — fails
    here with plain words and nothing is linked: there is no fallback
    that trusts the address on its own. */
type WalletProof = {
  challenge: string;
  publicNonce: string;
  signature: string;
};
type ProvenWalletConn = WalletConn & WalletProof;

async function proveWalletOwnership(
  walletAddress: string,
): Promise<WalletProof> {
  const { challenge } = await api.requestWalletChallenge({ walletAddress });
  const p = getTariProvider();
  if (!p) {
    throw new Error(
      "No Tari wallet found in this browser. Install Sapient or open Doorlist inside Tari Universe, then try again.",
    );
  }
  const proof = (await withTimeout(
    p.request({
      method: "tari_signWalletOwnershipChallenge",
      params: { challenge },
    }),
    120000,
    "The wallet did not answer in 2 minutes, so nothing was linked. Try again in a moment.",
  )) as {
    walletAddress?: string;
    publicNonce?: string;
    signature?: string;
  };
  if (
    !proof ||
    typeof proof.publicNonce !== "string" ||
    typeof proof.signature !== "string"
  ) {
    throw new Error(
      "The wallet did not sign the ownership proof. Approve it in Sapient and try again.",
    );
  }
  if (proof.walletAddress && proof.walletAddress !== walletAddress) {
    throw new Error(
      "The wallet signed with a different address than the one it shared. Connect again.",
    );
  }
  return {
    challenge,
    publicNonce: proof.publicNonce,
    signature: proof.signature,
  };
}

/** connectSapientWallet, plus the ownership proof the server now
    requires before any wallet is linked or signed in with. */
async function connectSapientWalletProven(): Promise<ProvenWalletConn> {
  const w = await connectSapientWallet();
  const proof = await proveWalletOwnership(w.walletAddress);
  return { ...w, ...proof };
}

/** Asks the wallet to forget this page, best effort: the account link
    inside Doorlist is removed by the disconnectWallet action either
    way, and a wallet that is already gone must not block it. */
async function disconnectSapientWallet(): Promise<void> {
  const p = getTariProvider();
  if (!p) return;
  try {
    await p.request({ method: "tari_disconnect" });
  } catch {
    // The wallet may already be closed or gone; the Doorlist side of
    // the disconnect still stands.
  }
}

type TariBalance = {
  resourceAddress: string;
  symbol?: string;
  kind?: string;
  divisibility?: number;
  amount?: string;
  confidentialAmount?: string;
};

/* The Doorlist template, published on Esmeralda and verified on the
   public indexer. These are the publish facts for this one template:
   the address itself is read from the saved Tari config when it is
   there, and the publish transaction, fee and epoch below belong to
   that address only, so they are shown only alongside it. */
const DOORLIST_TEMPLATE_ADDRESS =
  "template_f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee";
const DOORLIST_PUBLISH_FEE = "3,085,988 uT (3.086 TARI)";
const DOORLIST_PUBLISH_EPOCH = 13380;
const DOORLIST_TEMPLATE_INDEXER_URL =
  "https://ootle-indexer-a.tari.com/templates/f591690c285518baa387e7a92a0a606aeda279b932fa95fdf8cc4f6500fe2dee";
/* The demo event windows live in ./demo-event: the long window
   for a first create, and the short window for a fresh create
   after the first event's sale has ended. */

async function payWithSapientWallet(
  amountTari: number,
  recipientWalletAddress: string,
): Promise<string> {
  const p = getTariProvider();
  if (!p) {
    throw new Error(
      "No Tari wallet found in this browser. Install Sapient or open Doorlist inside Tari Universe, then try again.",
    );
  }
  const balances = (await withTimeout(
    p.request({ method: "tari_getBalances" }),
    30000,
    "The wallet did not answer in time, so nothing was sent. Try again in a moment.",
  )) as TariBalance[];
  const list = Array.isArray(balances) ? balances : [];
  // Only a real TARI balance can pay: a fallback to any fungible
  // resource would send the wrong thing, so there is no fallback
  // past the TARI symbols here.
  const xtm = list.find(
    (b) =>
      (b.symbol === "XTM" || b.symbol === "XTR") && b.kind === "Fungible",
  );
  if (!xtm) {
    throw new Error("No TARI balance found in the connected wallet.");
  }
  const divisibility =
    typeof xtm.divisibility === "number" ? xtm.divisibility : 6;
  const rawAmount = String(Math.round(amountTari * 10 ** divisibility));
  const created = (await withTimeout(
    p.request({
      method: "tari_createTransactionRequest",
      params: {
        kind: "sendPrivately",
        resourceAddress: xtm.resourceAddress,
        recipientWalletAddress,
        amount: rawAmount,
        maxFee: "100000",
      },
    }),
    60000,
    "The wallet did not answer in time, so nothing was sent. Try again in a moment.",
  )) as { requestId?: string };
  const requestId = created?.requestId;
  if (!requestId) {
    throw new Error("The wallet did not create a payment request.");
  }
  const { status, note } = await pollTransactionRequest(p, requestId);
  if (status !== "approved") {
    throw new Error(
      note || `The payment was not approved. Wallet status: ${status}.`,
    );
  }
  const submitted = (await withTimeout(
    p.request({
      method: "tari_submitTransactionRequest",
      params: { requestId },
    }),
    60000,
    "The wallet did not answer in time, so nothing was sent. Try again in a moment.",
  )) as { transactionId?: string };
  if (!submitted?.transactionId) {
    throw new Error("The payment completed but returned no transaction id.");
  }
  return submitted.transactionId;
}

/** Polls one transaction request until it leaves pending, for at
    most timeoutMs. A wallet that never answers throws a plain
    timeout error, so the UI can never stick on "Waiting for
    wallet" and a timed out poll never reaches the submit step:
    no transaction id comes back, so no ticket is ever issued. */
async function pollTransactionRequest(
  p: TariWindow,
  requestId: string,
  timeoutMs = 120000,
): Promise<{ status: string; note: string }> {
  const started = Date.now();
  let status = "pending";
  let note = "";
  while (status === "pending") {
    if (Date.now() - started > timeoutMs) {
      throw new Error(
        "The wallet did not answer in time, so nothing was sent. Try again in a moment.",
      );
    }
    await new Promise((r) => setTimeout(r, 2000));
    const s = (await p.request({
      method: "tari_getTransactionRequest",
      params: { requestId },
    })) as { status?: string; note?: string; error?: string };
    status = typeof s?.status === "string" ? s.status : status;
    if (s?.note) note = s.note;
    if (s?.error) note = s.error;
  }
  return { status, note };
}

/** Runs one transaction through the official request trio:
    tari_createTransactionRequest opens the approval in Sapient,
    tari_getTransactionRequest is polled until it leaves pending,
    and tari_submitTransactionRequest submits an approved request.
    Returns the wallet's own submit result, untouched, so callers
    read the transaction id (and anything else, like a new component
    address) from what Sapient actually returned, never from a guess. */
async function runTransactionRequest(
  p: TariWindow,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const created = (await withTimeout(
    p.request({
      method: "tari_createTransactionRequest",
      params,
    }),
    60000,
    "The wallet did not answer in time, so nothing was sent. Try again in a moment.",
  )) as { requestId?: string };
  const requestId = created?.requestId;
  if (!requestId) {
    throw new Error("The wallet did not create a transaction request.");
  }
  const { status, note } = await pollTransactionRequest(p, requestId);
  if (status !== "approved") {
    throw new Error(
      note || `The transaction was not approved. Wallet status: ${status}.`,
    );
  }
  const submitted = (await withTimeout(
    p.request({
      method: "tari_submitTransactionRequest",
      params: { requestId },
    }),
    60000,
    "The wallet did not answer in time, so nothing was sent. Try again in a moment.",
  )) as Record<string, unknown>;
  if (!submitted?.transactionId) {
    throw new Error("The transaction completed but returned no transaction id.");
  }
  return submitted;
}

/** The connected account's component address. tari_requestAccounts
    and tari_getAccounts return account component addresses (the
    otl_ wallet address is a different value, for addressing private
    outputs to, and is never valid where a component belongs). */
async function getConnectedAccountComponent(): Promise<string> {
  const p = await ensureTariConnector();
  if (!p || p.isAvailable === false) {
    throw new Error(
      "No Tari wallet found in this browser. Install Sapient or open Doorlist inside Tari Universe, then try again.",
    );
  }
  let acc = (await withTimeout(
    p.request({ method: "tari_getAccounts" }),
    60000,
    "The wallet did not answer in time, so nothing was sent. Try again in a moment.",
  )) as string[];
  if (!Array.isArray(acc) || acc.length === 0) {
    acc = (await withTimeout(
      p.request({ method: "tari_requestAccounts" }),
      120000,
      "The wallet did not answer in 2 minutes, so nothing was sent. Try again in a moment.",
    )) as string[];
  }
  const component = (Array.isArray(acc) ? acc : []).find(
    (a) => typeof a === "string" && a.startsWith("component_"),
  );
  if (!component) {
    throw new Error(
      "Sapient did not share an account component address, so nothing was sent.",
    );
  }
  return component;
}

/** Finds the first component address inside a wallet or indexer
    result, or returns an empty string. Used only on values that
    came back from the wallet or the chain, so a found address is a
    real one; when nothing is found the caller saves nothing. */
function findComponentAddressIn(value: unknown): string {
  let text = "";
  try {
    text = typeof value === "string" ? value : JSON.stringify(value ?? "");
  } catch {
    text = "";
  }
  const m = text.match(/component_[0-9a-fA-F]{64}/);
  return m ? m[0] : "";
}

/** Buys one ticket on chain through the Doorlist event component:
    the template's buy method takes the payment as a bucket, so the
    money reaches it either as a stealth withdrawal
    (withdrawStealthAndExecute, the revealed bucket lands on the
    workspace at id 0) or, when the buyer holds only a revealed
    balance, as a plain account withdraw whose output is put on the
    workspace at key 0 and handed to buy from there. Either way the
    transaction id returned is the one Sapient returned. Every
    instruction is built by ./tari-instructions, in the wallet's own
    shape: CallMethod with { call: { Address } }, and every argument
    a { Literal } of its CBOR bytes (raw strings and numbers do not
    deserialize).
    Buy returns (ticket, change), and a bucket left on the workspace
    with nowhere to go fails the whole transaction with
    DanglingResources — that is what killed the live buy on
    2026-11-29 (tx f9fcec43…, "1 dangling buckets remain after
    transaction execution"). So after buy, the ticket bucket (offset
    0) is deposited into the buyer's account. The change bucket
    (offset 1) is NOT deposited: the payment is always exactly the
    face price in this code, so the change bucket is empty, and
    depositing an empty bucket is unnecessary risk. */
async function payOnChainBuyTicket(
  amountTari: number,
  componentAddress: string,
): Promise<string> {
  const p = await ensureTariConnector();
  if (!p || p.isAvailable === false) {
    throw new Error(
      "No Tari wallet found in this browser. Install Sapient or open Doorlist inside Tari Universe, then try again.",
    );
  }
  const balances = (await withTimeout(
    p.request({ method: "tari_getBalances" }),
    30000,
    "The wallet did not answer in time, so nothing was sent. Try again in a moment.",
  )) as TariBalance[];
  const list = Array.isArray(balances) ? balances : [];
  // Only a real TARI balance can pay for a ticket. A stealth TARI
  // balance counts too: the wallet holds TARI privately as a
  // stealth balance, so kind Stealth is a TARI balance here. An
  // unrelated resource never does: the old fallback to the first
  // balance in the list could have picked one, so it is gone. No
  // TARI balance is a plain error, not a guess at another resource.
  const tari =
    list.find((b) => b.symbol === "XTM" || b.symbol === "XTR") ??
    list.find((b) => b.kind === "Stealth");
  if (!tari) {
    throw new Error("No TARI balance found in the connected wallet.");
  }
  const divisibility =
    typeof tari.divisibility === "number" ? tari.divisibility : 6;
  const rawAmount = String(Math.round(amountTari * 10 ** divisibility));
  const stealthAmount = (() => {
    try {
      return BigInt(tari.confidentialAmount ?? "0");
    } catch {
      return 0n;
    }
  })();

  if (stealthAmount > 0n) {
    // The ticket bucket needs a home too, and it can only be
    // deposited into the buyer's account, so the account component
    // is read here and registered as a related component. The buy
    // output is saved at workspace id 2: ids 0 and 1 are already
    // used by the withdrawStealthAndExecute follow-up. The payment
    // workspace id stays 0: the llms-full integration doc says id 1
    // for withdrawStealthAndExecute while the main integration page
    // says id 0, and that conflict is unresolved — the live failure
    // was on the plain path, so the payment id is left as it is.
    const account = await getConnectedAccountComponent();
    const submitted = await runTransactionRequest(p, {
      kind: "withdrawStealthAndExecute",
      resourceAddress: tari.resourceAddress,
      amount: rawAmount,
      workspaceVarName: "payment",
      followUpInstructions: [
        // The revealed bucket lands on the workspace at id 0 (the
        // integration docs name id 0 for withdrawStealthAndExecute).
        buildBuyTicketInstruction(componentAddress, 0),
        buildPutLastOnWorkspace(2),
        buildDepositInstruction(account, 2, 0),
      ],
      relatedComponents: [componentAddress, account],
      maxFee: "200000",
    });
    return String(submitted.transactionId);
  }

  const account = await getConnectedAccountComponent();
  const submitted = await runTransactionRequest(p, {
    kind: "instructions",
    instructions: [
      buildWithdrawInstruction(account, tari.resourceAddress, rawAmount),
      buildPutLastOnWorkspace(0),
      buildBuyTicketInstruction(componentAddress, 0),
      // Buy returns (ticket, change): save the tuple at key 1 and
      // deposit only offset 0, the ticket, into the buyer's account.
      // The change bucket (offset 1) is empty — the payment is
      // always exactly the face price — so it is not deposited.
      buildPutLastOnWorkspace(1),
      buildDepositInstruction(account, 1, 0),
    ],
    maxFee: "200000",
  });
  return String(submitted.transactionId);
}

function TariTab() {
  const indexerQ = useQuery({ queryKey: ["indexer-status"], queryFn: () => api.getIndexerStatus({}) });
  const profileQ = useQuery({ queryKey: ["profile"], queryFn: () => api.getProfile({}) });
  const tariConfigQ = useQuery({ queryKey: ["tari-config"], queryFn: () => api.getTariConfig({}) });
  const queryClient = useQueryClient();
  const [net, setNet] = useState<"mainnet" | "esmeralda">("mainnet");
  const [substateId, setSubstateId] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [txId, setTxId] = useState("");
  const [lookupMsg, setLookupMsg] = useState("");
  const [walletMsg, setWalletMsg] = useState("");
  const [accounts, setAccounts] = useState<string[]>([]);
  const [walletNetwork, setWalletNetwork] = useState("");
  const [walletAddress, setWalletAddress] = useState("");
  const [balances] = useState<string>("");
  const [caps] = useState<string>("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createMsg, setCreateMsg] = useState("");
  const [showContinueWithoutDryRun, setShowContinueWithoutDryRun] =
    useState(false);
  const [showContinueFresh, setShowContinueFresh] = useState(false);
  const [createdComponent, setCreatedComponent] = useState("");
  const [createdTx, setCreatedTx] = useState("");
  const [copiedAddr, setCopiedAddr] = useState("");
  const shortAddr = (a: string) =>
    a.length > 20 ? `${a.slice(0, 10)}…${a.slice(-6)}` : a;
  const copyAddr = async (a: string) => {
    try {
      await navigator.clipboard.writeText(a);
      setCopiedAddr(a);
      window.setTimeout(() => setCopiedAddr(""), 2000);
    } catch {
      /* Clipboard unavailable; the truncated address is still shown. */
    }
  };

  const substateLookup = useMutation({
    mutationFn: async () => await api.lookupSubstate({ network: net, substateId: substateId.trim() }),
    onSuccess: (r) => setLookupMsg(r.summary),
    onError: (e) => setLookupMsg(e.message),
  });
  const templateLookup = useMutation({
    mutationFn: async () => await api.lookupTemplate({ network: net, templateAddress: templateId.trim() }),
    onSuccess: (r) => setLookupMsg(r.summary),
    onError: (e) => setLookupMsg(e.message),
  });
  const txLookup = useMutation({
    mutationFn: async () => await api.lookupTransaction({ network: net, transactionId: txId.trim() }),
    onSuccess: (r) => setLookupMsg(r.summary),
    onError: (e) => setLookupMsg(e.message),
  });

  const refreshWallet = async () => {
    const d = await detectTariWallet();
    if (d.state === "none") {
      setAccounts([]);
      setWalletMsg("No Tari wallet can reach this page right now. On a computer that means the Sapient extension is not installed. On a phone, Connect pairs with Sapient on the phone instead. You can also carry on without a wallet.");
      return;
    }
    if (d.state === "pairing") {
      setAccounts([]);
      setWalletMsg("This page is ready to pair with Sapient on a phone. Tap Connect wallet: on a phone Sapient opens for approval, and on a computer a code appears for a phone to scan.");
      return;
    }
    try {
      const p = getTariProvider();
      const nw = (await p?.request({ method: "tari_getNetwork" })) as string;
      setWalletNetwork(typeof nw === "string" ? nw : "");
      if (d.state === "connected") {
        setAccounts(d.accounts);
        setWalletMsg("Sapient is here and an account is already shared with this page.");
      } else {
        setAccounts([]);
        setWalletMsg(d.transport === "embedded" ? "You are inside Tari Universe, so its wallet is right here. Tap Connect wallet to share an account." : "Sapient is installed in this browser. Tap Connect wallet and approve in Sapient to share an account.");
      }
    } catch (e) { setWalletMsg(e instanceof Error ? e.message : "Wallet read failed"); }
  };
  const connectWallet = async () => {
    try {
      const w = await connectSapientWalletProven();
      setAccounts([w.walletAddress]);
      setWalletAddress(w.walletAddress);
      setWalletNetwork(w.network);
      setWalletMsg("Connected through Sapient. Every payment still asks for your approval inside the wallet before anything is sent.");
      // Link it to the account too. The ticket card reads the LINKED
      // wallet on the profile, not this page's live session: a member
      // who only connected here still looked walletless when buying,
      // and the buy silently fell through to an app ticket. With no
      // signed-in account there is nothing to link, and the live
      // session above still stands on its own.
      const pid = profileQ.data?.profile?.accountId;
      if (pid) {
        try {
          await api.connectWallet({
            accountId: pid,
            walletAddress: w.walletAddress,
            network: w.network,
            challenge: w.challenge,
            publicNonce: w.publicNonce,
            signature: w.signature,
          });
          queryClient.invalidateQueries({ queryKey: ["profile"] });
          setWalletMsg("Connected through Sapient, and linked to your account, so wallet prices and tickets on Tari work. Every payment still asks for your approval inside the wallet before anything is sent.");
        } catch {
          // The live session stands; the link can be done in the profile.
        }
      }
    } catch (e) { setWalletMsg(walletErrorText(e, "connect")); }
  };

  const savedConfig = tariConfigQ.data?.config ?? null;
  const templateAddress =
    savedConfig?.templateAddress || DOORLIST_TEMPLATE_ADDRESS;
  const componentAddress =
    createdComponent || savedConfig?.componentAddress || "";
  const walletConnected =
    accounts.length > 0 ||
    !!walletAddress ||
    !!profileQ.data?.profile?.walletConnected;

  /* Creates the demo event as a real component of the published
     template on Esmeralda. Two checks go first and neither prompts:
     the server pre-flight (indexer, template, account, sale window,
     instruction shape — everything checkable without the wallet), then
     the wallet's own dry run, under a 45-second timeout so a request
     that never settles cannot stick the button. Only a passing dry
     run is followed by the real call through the transaction request
     trio. If the wallet alone cannot reach the indexer, the dry run
     never judged the transaction, so the member is offered a
     continue-anyway path instead of being blocked: Sapient still asks
     for approval first, and the chain rejects an invalid transaction.
     The new component address is read back from the submitted
     transaction's own result and from the indexer lookup, and only an
     address actually found there is saved. Any failure shows the
     wallet or chain reason in plain words and saves nothing. */
  /* fresh = true puts a fresh demo event on Tari with the short
     window (sale ends 12 steps out), for when the first event's
     sale has already ended and no more tickets can be bought from
     it. The long window stays for a first create. */
  const createDemoEvent = async (skipDryRun = false, fresh = false) => {
    setCreateMsg("");
    setShowContinueWithoutDryRun(false);
    setShowContinueFresh(false);
    setCreateBusy(true);
    try {
      const cfg = savedConfig;
      const tpl = cfg?.templateAddress || DOORLIST_TEMPLATE_ADDRESS;
      let saleStart =
        indexerQ.data?.networks.find((n) => n.network === "esmeralda")
          ?.currentEpoch ?? null;
      if (saleStart === null) {
        const fresh = await indexerQ.refetch();
        saleStart =
          fresh.data?.networks.find((n) => n.network === "esmeralda")
            ?.currentEpoch ?? null;
      }
      if (saleStart === null) {
        setCreateMsg(
          "The current Esmeralda step could not be read from Tari, so the event was not created. Check the live status above and try again.",
        );
        return;
      }
      const window = fresh
        ? freshDemoEpochWindow(saleStart)
        : demoEpochWindow(saleStart);
      const account = await getConnectedAccountComponent();
      // Built by ./tari-instructions in the wallet's own shape:
      // CallFunction { address (bare hex), function, args }, every
      // argument a { Literal } of its CBOR bytes. The old inline
      // shape ({ call: { Address }, ... } with raw arguments) is what
      // the dry run rejected with "data did not match any variant of
      // untagged enum TransactionInput".
      const instructions = [
        buildCreateEventInstruction({
          templateAddress: tpl,
          eventName: "Doorlist Live Demo - First Door",
          priceMicroTari: "10000000",
          capacity: 10,
          saleStartEpoch: saleStart,
          saleEndEpoch: window.saleEnd,
          eventEpoch: window.event,
          refundDeadlineEpoch: window.refundDeadline,
          organiserComponent: account,
          venueComponent: account,
          organiserBps: 8000,
          venueBps: 2000,
        }),
      ];
      // Server pre-flight first: the server can reach the Esmeralda
      // indexer and checks the template, the account, the sale window
      // and the instruction shape. A failure here would also fail the
      // wallet dry run, so the member gets this plain reason and the
      // wallet is never asked. A full execution dry run cannot run
      // server-side — sealing the transaction needs the wallet's key
      // — so a passing pre-flight still goes through the wallet dry
      // run below, under its timeout.
      try {
        const preflight = await withTimeout(
          api.dryRunCreateEvent({
            templateAddress: tpl,
            accountComponent: account,
            saleStartEpoch: saleStart,
            saleEndEpoch: window.saleEnd,
            eventEpoch: window.event,
            refundDeadlineEpoch: window.refundDeadline,
            maxFee: "500000",
            instructions,
          }),
          35000,
          "The server's pre-flight check did not answer in 35 seconds, so nothing was sent. Try again in a moment.",
        );
        if (!preflight.passed) {
          setCreateMsg(
            preflight.reason ||
              "The pre-flight check did not pass, so nothing was submitted.",
          );
          return;
        }
      } catch (e) {
        setCreateMsg(
          e instanceof Error
            ? e.message
            : "The pre-flight check failed, so nothing was submitted.",
        );
        return;
      }
      const p = await ensureTariConnector();
      if (!p || p.isAvailable === false) {
        throw new Error(
          "No Tari wallet found in this browser. Install Sapient or open Doorlist inside Tari Universe, then try again.",
        );
      }
      if (!skipDryRun) {
        try {
          const dry = (await withTimeout(
            p.request({
              method: "tari_signAndSubmitTransaction",
              params: { instructions, maxFee: "500000", dryRun: true },
            }),
            45000,
            "The wallet did not answer in 45 seconds, so nothing was submitted.",
          )) as { error?: string } | null;
          if (dry && typeof dry === "object" && dry.error) {
            throw new Error(dry.error);
          }
        } catch (e) {
          if (classifyDryRunError(e) === "indexer-unreachable") {
            setCreateMsg(
              "The wallet could not reach Tari's record, so the check could not run in advance. The server's own checks passed, and nothing has been sent. You can continue anyway. Sapient still asks you to approve the real transaction first, and the chain will reject it if it is invalid.",
            );
            if (fresh) {
              setShowContinueFresh(true);
            } else {
              setShowContinueWithoutDryRun(true);
            }
            return;
          }
          setCreateMsg(
            `The advance check did not pass, so nothing was submitted. ${walletErrorText(e, "pay")}`,
          );
          return;
        }
      }
      const submitted = await runTransactionRequest(p, {
        kind: "instructions",
        instructions,
        maxFee: "500000",
      });
      const txId = String(submitted.transactionId);
      let found = findComponentAddressIn(submitted);
      if (!found) {
        try {
          const result = await p.request({
            method: "tari_getTransactionResult",
            params: { transactionId: txId },
          });
          found = findComponentAddressIn(result);
        } catch {
          // The wallet result above is the first source; the indexer
          // lookup below still runs either way.
        }
      }
      try {
        await api.lookupTransaction({
          network: "esmeralda",
          transactionId: txId,
        });
      } catch {
        // The lookup is a read back, not the submission itself; a
        // slow indexer answer does not undo a submitted transaction.
      }
      if (!found) {
        setCreatedTx(txId);
        setCreateMsg(
          `The payment was sent (${txId}), but no new address for the demo event could be read back from it, so nothing was saved. Look the payment up below to check it on Tari's record.`,
        );
        return;
      }
      // Security fix chain 2026-11-29 (H2): the new component is
      // bound to the demo event it was created for, so the server can
      // tell on-chain events from app events by the event row. The
      // event is found by its title; if it is not in the list yet,
      // the config still saves and the binding waits for the next
      // save (the deploy migration backfills the seeded demo event
      // from the saved config).
      let demoEventId: number | undefined;
      try {
        const evs = await api.listEvents({});
        demoEventId = evs.events.find(
          (e) => e.title === "Doorlist Live Demo - First Door",
        )?.id;
      } catch {
        // The config save below still stands; the binding is best
        // effort here.
      }
      await api.saveTariConfig({
        network: cfg?.network ?? "esmeralda",
        templateAddress: tpl,
        componentAddress: found,
        tariPaymentAddress: cfg?.tariPaymentAddress ?? "",
        codeUrl: cfg?.codeUrl ?? "",
        appUrl: cfg?.appUrl ?? "",
        description: cfg?.description ?? "",
        announcementUrl: cfg?.announcementUrl ?? "",
        announcementPlatform: cfg?.announcementPlatform ?? "none",
        licence: cfg?.licence ?? "MIT",
        eventId: demoEventId,
      });
      setCreatedComponent(found);
      setCreatedTx(txId);
      // The new component overwrites the saved one, so the buy box
      // buys against this event from now on. The old component stays
      // on chain, just no longer referenced. Door mode reads this
      // start epoch so it does not claim the old event has started.
      recordDemoEventEpoch(window.event);
      setCreateMsg(
        fresh
          ? "A fresh demo event is on Tari now, and its address is saved. Tickets can be bought on Tari from it."
          : "The demo event is on Tari now, and its address is saved.",
      );
      queryClient.invalidateQueries({ queryKey: ["tari-config"] });
    } catch (e) {
      setCreateMsg(walletErrorText(e, "pay"));
    } finally {
      setCreateBusy(false);
    }
  };

  return (
    <div>
      <h2 className="font-display mt-2 text-2xl font-bold">Live</h2>
      <p className="text-sm text-[var(--dim)]">Live info from Tari. It updates by itself, nothing here is saved.</p>

      <div className="mt-4 space-y-2 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden="true" className="dl-live-dot inline-block h-2.5 w-2.5 rounded-full" style={{ background: templateAddress ? "var(--lime-bright)" : "var(--accent)" }} />
          {templateAddress ? "Doorlist is live on Tari" : "Doorlist is not on Tari yet"}
        </p>
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden="true" className="dl-live-dot inline-block h-2.5 w-2.5 rounded-full" style={{ background: componentAddress ? "var(--lime-bright)" : "var(--accent)" }} />
          {componentAddress ? "Demo event is on Tari" : "Demo event is not on Tari yet"}
        </p>
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden="true" className="dl-live-dot inline-block h-2.5 w-2.5 rounded-full" style={{ background: walletConnected ? "var(--lime-bright)" : "var(--accent)" }} />
          {walletConnected ? "Your wallet is connected" : "Your wallet is not connected"}
        </p>
      </div>

      <LiveFeed />

      <SectionTitle>Doorlist on Tari</SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm font-semibold">
          {componentAddress
            ? "Demo event is on Tari."
            : "Demo event is not on Tari yet."}
        </p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          {componentAddress
            ? "Paid tickets are real tickets on Tari."
            : "Tickets are saved in Doorlist until the demo event is put on Tari. Then paid tickets are real tickets on Tari."}
        </p>
        <details className="mt-3 rounded-2xl bg-[var(--surface-2)] p-3">
          <summary className="cursor-pointer text-sm font-bold">
            Details
          </summary>
          <div className="mt-2 space-y-1.5 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              <span>
                Template:{" "}
                <span className="font-mono font-semibold">{shortAddr(templateAddress)}</span>
              </span>
              <button
                type="button"
                aria-label="Copy template address"
                onClick={() => void copyAddr(templateAddress)}
                className="rounded-full border border-[var(--border)] px-2.5 py-1 text-xs font-bold"
              >
                {copiedAddr === templateAddress ? "Copied" : "Copy"}
              </button>
            </p>
            <p>
              Network: <span className="font-semibold">Esmeralda</span>
            </p>
            <p>
              Demo event on Tari:{" "}
              {componentAddress ? (
                <span className="font-mono font-semibold">{shortAddr(componentAddress)}</span>
              ) : (
                <span className="font-semibold">Not on Tari yet</span>
              )}
            </p>
            {createdTx && (
              <p>
                Demo event transaction:{" "}
                <span className="font-mono font-semibold">{shortAddr(createdTx)}</span>
              </p>
            )}
            {templateAddress === DOORLIST_TEMPLATE_ADDRESS && (
              <p className="dl-num text-[var(--dim)]">
                Published at epoch {DOORLIST_PUBLISH_EPOCH} · fee{" "}
                {DOORLIST_PUBLISH_FEE}
              </p>
            )}
            <p>
              <a
                href={DOORLIST_TEMPLATE_INDEXER_URL}
                target="_blank"
                rel="noreferrer"
                className="font-bold underline"
              >
                View on indexer
              </a>
            </p>
          </div>
        </details>
        {walletConnected && !componentAddress && (
          <>
            <button
              type="button"
              aria-label="Put the demo event on Tari"
              disabled={createBusy}
              onClick={() => void createDemoEvent()}
              className="dl-press mt-3 rounded-full px-4 py-2 text-sm font-bold"
              style={{ background: "var(--accent)", color: "#fff" }}
            >
              {createBusy ? "Putting it on Tari…" : "Put the demo event on Tari"}
            </button>
            <p className="mt-2 text-sm text-[var(--dim)]">
              This puts the demo event on Tari. You approve it in your
              wallet first, and your wallet shows the fee before you approve.
            </p>
          </>
        )}
        {walletConnected && componentAddress && (
          <>
            <button
              type="button"
              aria-label="Put a fresh demo event on Tari"
              disabled={createBusy}
              onClick={() => void createDemoEvent(false, true)}
              className="dl-press mt-3 rounded-full px-4 py-2 text-sm font-bold"
              style={{ background: "var(--accent)", color: "#fff" }}
            >
              {createBusy ? "Putting it on Tari…" : "Put a fresh demo event on Tari"}
            </button>
            <p className="mt-2 text-sm text-[var(--dim)]">
              The first demo event&apos;s sale has ended, so no more tickets
              can be bought on Tari from it. This puts a fresh one on Tari
              with a sale that is open now.
            </p>
          </>
        )}
        {showContinueFresh && walletConnected && componentAddress && (
          <>
            <button
              type="button"
              aria-label="Continue without the advance check"
              disabled={createBusy}
              onClick={() => void createDemoEvent(true, true)}
              className="dl-press mt-3 rounded-full px-4 py-2 text-sm font-bold"
              style={{ background: "var(--accent)", color: "#fff" }}
            >
              Continue anyway — Sapient still asks me to approve
            </button>
            <p className="mt-2 text-sm text-[var(--dim)]">
              Tari&apos;s record could not be reached just now, so this skips
              that check. Your wallet still asks you to approve before
              anything is sent.
            </p>
          </>
        )}
        {showContinueWithoutDryRun && walletConnected && !componentAddress && (
          <>
            <button
              type="button"
              aria-label="Continue without the advance check"
              disabled={createBusy}
              onClick={() => void createDemoEvent(true)}
              className="dl-press mt-3 rounded-full px-4 py-2 text-sm font-bold"
              style={{ background: "var(--accent)", color: "#fff" }}
            >
              Continue anyway — Sapient still asks me to approve
            </button>
            <p className="mt-2 text-sm text-[var(--dim)]">
              Tari&apos;s record could not be reached just now, so this skips
              that check. Your wallet still asks you to approve before
              anything is sent.
            </p>
          </>
        )}
        {createMsg && (
          <p className="mt-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-relaxed" role="status">
            {createMsg}
          </p>
        )}
      </div>

      <SectionTitle>Tari network</SectionTitle>
      <p className="mb-3 text-sm text-[var(--dim)]">
        This is Tari&apos;s live record. It updates by itself.
      </p>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label="Refresh live Tari network status" onClick={() => indexerQ.refetch()} className="rounded-full px-4 py-2 text-sm font-bold" style={{ background: "var(--accent)", color: "#fff" }}>Refresh live status</button>
          <span className="text-xs text-[var(--dim)]">{indexerQ.data ? `Checked ${fmtTime(indexerQ.data.checkedAt)} on ${fmtDate(indexerQ.data.checkedAt)}` : indexerQ.isPending ? "Reading Tari network now" : "Not checked yet"}</span>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(indexerQ.data?.networks ?? []).map((n) => (
            <div key={n.network} className="rounded-2xl border border-[var(--border)] p-3">
              <p className="flex items-center gap-2 font-display text-base font-bold">
                <span aria-hidden="true" className="dl-live-dot inline-block h-2.5 w-2.5 rounded-full" style={{ background: n.ok ? "var(--lime-bright)" : "var(--accent)" }} />
                {n.network === "mainnet" ? "Mainnet" : "Esmeralda"}
              </p>
              {n.ok ? (<p className="mt-2 text-sm">Live</p>) : (<p className="mt-2 text-sm" style={{ color: "var(--accent-text)" }}>Not answering right now. {n.error}</p>)}
              {n.ok && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm font-bold">Details</summary>
                  <p className="dl-num mt-1 text-sm text-[var(--dim)]">Epoch {n.currentEpoch ?? "unknown"}</p>
                </details>
              )}
            </div>
          ))}
        </div>
      </div>

      <SectionTitle>Your Tari wallet</SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm leading-relaxed">Sapient is the free Tari wallet. Connect it here to pay with Tari, then link it in your profile for 25% off tickets you pay for with your wallet.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" aria-label="Check Sapient wallet status" onClick={refreshWallet} className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold">Check wallet</button>
          <button type="button" aria-label="Connect wallet" onClick={connectWallet} className="rounded-full px-4 py-2 text-sm font-bold" style={{ background: "var(--plum)", color: "#f6f1e7" }}>Connect wallet</button>
        </div>
        {walletMsg && <p className="mt-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-relaxed" role="status">{walletMsg}</p>}
        {accounts.length > 0 && <p className="mt-2 text-sm">Accounts: {accounts.map(shortAddr).join(", ")}</p>}
        {walletNetwork && <p className="mt-1 text-sm">Network: {walletNetwork}</p>}
        {walletAddress && <p className="mt-1 text-sm">Wallet address: {shortAddr(walletAddress)}</p>}
        {balances && <pre className="mt-2 max-h-40 overflow-auto rounded-2xl bg-[var(--surface-2)] p-3 text-xs whitespace-pre-wrap">Balances. {balances}</pre>}
        {caps && <pre className="mt-2 max-h-40 overflow-auto rounded-2xl bg-[var(--surface-2)] p-3 text-xs whitespace-pre-wrap">Wallet features. {caps}</pre>}
        
      </div>

      <details className="dl-zoom mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <summary className="cursor-pointer text-sm font-bold">
          Advanced lookup
        </summary>
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            <select aria-label="Network for indexer lookups" value={net} onChange={(e) => setNet(e.target.value as "mainnet" | "esmeralda")} className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"><option value="mainnet">Mainnet</option><option value="esmeralda">Esmeralda</option></select>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row"><input {...FIELDS.lookupSubstate.substateId} aria-label="Substate address to look up" placeholder="component_ plus 64 hex, or resource_ or template_" value={substateId} onChange={(e) => setSubstateId(e.target.value)} className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm" /><button type="button" aria-label="Look up this substate on the indexer" disabled={!substateId.trim() || substateLookup.isPending} onClick={() => substateLookup.mutate()} className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold">Read substate</button></div>
          <div className="flex flex-col gap-2 sm:flex-row"><input {...FIELDS.lookupTemplate.templateAddress} aria-label="Template address to look up" placeholder="template_ plus 64 hex" value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm" /><button type="button" aria-label="Look up this template on the indexer" disabled={!templateId.trim() || templateLookup.isPending} onClick={() => templateLookup.mutate()} className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold">Read template</button></div>
          <div className="flex flex-col gap-2 sm:flex-row"><input {...FIELDS.lookupTransaction.transactionId} aria-label="Transaction id to look up" placeholder="Transaction id or hash" value={txId} onChange={(e) => setTxId(e.target.value)} className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm" /><button type="button" aria-label="Look up this transaction result on the indexer" disabled={!txId.trim() || txLookup.isPending} onClick={() => txLookup.mutate()} className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold">Read result</button></div>
          {lookupMsg && <p className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm" role="status">{lookupMsg}</p>}
        </div>
      </details>

      </div>
  );
}

/* ---------------- Organiser ---------------- */

const CHECKLIST_DEFS = [
  {
    key: "licence",
    label: "Check your event page reads right",
    hint: "Name, date, venue, entrance and ticket prices, all as your buyers will see them.",
  },
  {
    key: "template",
    label: "Share your event link",
    hint: "Send the Discover link to the people you want there.",
  },
  {
    key: "demo-event",
    label: "Create claim links for anyone without a wallet",
    hint: "One link gives one person one ticket, saved to their name. No wallet needed.",
  },
  {
    key: "evidence",
    label: "Charge a phone for door mode",
    hint: "Door mode scans ticket QR codes with the camera. A typed code works too.",
  },
  {
    key: "video",
    label: "Decide who runs the door with you",
    hint: "Your door phone and your own phone can both stay signed in now. Sign the door phone in once and it stays signed in.",
  },
  {
    key: "announcement",
    label: "Post a welcome note in the event chat",
    hint: "Ticket holders see it when they open the event.",
  },
  {
    key: "submission",
    label: "On the day: check people in, then settle",
    hint: "Each scan marks the ticket used and saves a proof of attendance collectible. Settle pays out the organiser and venue shares when the event ends.",
  },
] as const;

function OrganiserTab({
  events,
  profile,
}: {
  events: EventT[];
  profile: ProfileT | null;
}) {
  // A signed-in member manages every event on the board, not only
  // the ones carrying their own name as organiser. The demo event
  // is organised by "Doorlist" while the signed-in member is RAV3N,
  // so filtering by organiser name hid the demo event here and the
  // door scan was checked against the wrong event. The server gates
  // organiser actions by session only, with no organiser-name check,
  // so showing all events matches the server's access model.
  const myEvents = profile ? events : [];
  const [eventId, setEventId] = useState<number | null>(null);
  const ev =
    myEvents.find((e) => e.id === eventId) ?? myEvents[0] ?? null;

  return (
    <div>
      <h2 className="font-display mt-2 text-2xl font-bold">Organiser</h2>
      <p className="text-sm text-[var(--dim)]">
        Your events, the revenue vault and settle split, claim links,
        door check in and the event day checklist.
      </p>

      {!profile && (
        <p className="mt-4 dl-zoom rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
          Set up your profile first. Events you create carry your profile
          name as the organiser.
        </p>
      )}
      {profile && myEvents.length === 0 && (
        <p className="mt-4 dl-zoom rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
          No events on the board yet. Create one from Discover and it
          appears here.
        </p>
      )}

      {myEvents.length > 1 && (
        <select
          aria-label="Choose which of your events to manage"
          value={ev?.id ?? ""}
          onChange={(e) => setEventId(Number(e.target.value))}
          className="mt-4 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold"
        >
          {myEvents.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title} · {fmtDate(e.startsAt)}
            </option>
          ))}
        </select>
      )}

      {ev && <OrganiserEvent ev={ev} />}

      <details className="dl-zoom mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <summary className="cursor-pointer text-sm font-bold">
          Before the day
        </summary>
        <LaunchChecklist />
        <HonestLimits />
      </details>
    </div>
  );
}

function OrganiserEvent({ ev }: { ev: EventT }) {
  const statsQ = useQuery({
    queryKey: ["org-stats", ev.id],
    queryFn: () => api.organiserStats({ eventId: ev.id }),
  });
  const linksQ = useQuery({
    queryKey: ["claim-links", ev.id],
    queryFn: () => api.listClaimLinks({ eventId: ev.id }),
  });
  const queueQ = useQuery({
    queryKey: ["offline-queue", ev.id],
    queryFn: () => api.listOfflineQueue({ eventId: ev.id }),
  });
  const orgSplitsQ = useQuery({
    queryKey: ["splits", ev.id],
    queryFn: () => api.listSplits({ eventId: ev.id }),
  });
  const orgMarketQ = useQuery({
    queryKey: ["resale-market"],
    queryFn: () => api.listResaleMarket({}),
  });
  const doorIndexerQ = useQuery({
    queryKey: ["indexer-status"],
    queryFn: () => api.getIndexerStatus({}),
  });
  const esmeraldaEpoch =
    doorIndexerQ.data?.networks.find((n) => n.network === "esmeralda")
      ?.currentEpoch ?? null;
  const s = statsQ.data;
  const [linkMsg, setLinkMsg] = useState("");
  const [doorCode, setDoorCode] = useState("");
  const [doorError, setDoorError] = useState("");
  const [offline, setOffline] = useState(false);
  const [doorResult, setDoorResult] = useState<{
    kind: "valid" | "already_used" | "invalid" | "queued";
    text: string;
  } | null>(null);
  const [syncMsg, setSyncMsg] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanStreamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  // One decode at a time: without this, overlapping 350ms ticks
  // could both decode the same QR and both call check in.
  const scanDecodingRef = useRef(false);

  const stopScanner = () => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    scanStreamRef.current?.getTracks().forEach((t) => t.stop());
    scanStreamRef.current = null;
    setScanning(false);
  };

  useEffect(() => stopScanner, []);

  const startScanner = async () => {
    setScanNote("");
    setDoorError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanNote(
        "This browser cannot scan with the camera. Type or paste the code printed under the QR instead. That checks the exact same ticket.",
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      scanStreamRef.current = stream;
      setScanning(true);
      requestAnimationFrame(async () => {
        const video = videoRef.current;
        if (!video) {
          stopScanner();
          return;
        }
        video.srcObject = stream;
        await video.play().catch(() => {});
        // Fast path when the platform offers a BarcodeDetector; plain
        // jsQR decoding of the video frames everywhere else, so the
        // scan works on iPhone Chrome, iOS Safari and Firefox too.
        const Detector = getBarcodeDetector();
        const bd = Detector ? new Detector({ formats: ["qr_code"] }) : null;
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const onRaw = (raw: string) => {
          const scanned = ticketCodeFromQr(raw);
          stopScanner();
          setDoorCode(scanned);
          setScanNote(`Scanned ticket ${scanned}. Checking it now.`);
          checkIn.mutate(scanned);
        };
        scanTimerRef.current = window.setInterval(async () => {
          const v = videoRef.current;
          if (!v || v.readyState < 2) return;
          if (scanDecodingRef.current) return;
          scanDecodingRef.current = true;
          try {
            if (bd) {
              const found = await bd.detect(v);
              const raw = found[0]?.rawValue;
              if (raw) onRaw(raw);
              return;
            }
            if (!ctx || !v.videoWidth || !v.videoHeight) return;
            // Downscale before decoding: a QR reads fine at 640px
            // wide, and decoding a full phone frame every tick is
            // slow on a low end phone.
            const scale = Math.min(1, 640 / v.videoWidth);
            const w = Math.max(1, Math.round(v.videoWidth * scale));
            const h = Math.max(1, Math.round(v.videoHeight * scale));
            if (canvas.width !== w) canvas.width = w;
            if (canvas.height !== h) canvas.height = h;
            ctx.drawImage(v, 0, 0, w, h);
            const frame = ctx.getImageData(0, 0, w, h);
            const raw = decodeQrImageData(frame.data, frame.width, frame.height);
            if (raw) onRaw(raw);
          } catch {
            /* a frame that will not decode is normal; keep scanning */
          } finally {
            scanDecodingRef.current = false;
          }
        }, 350);
      });
    } catch {
      setScanning(false);
      setScanNote(
        "The camera did not open. Allow camera access for this site, or type the code printed under the QR instead.",
      );
    }
  };

  const createLink = useMutation({
    mutationFn: async (ticketTypeId: number) =>
      await api.createClaimLink({ ticketTypeId }),
    onSuccess: (r) => setLinkMsg(`New claim link: ${r.code}. Send it to one person.`),
    onError: (e) => setLinkMsg(e.message),
  });
  const checkIn = useMutation({
    mutationFn: async (ticketCode: string) =>
      await api.checkIn({
        eventId: ev.id,
        ticketCode,
        offline,
      }),
    onSuccess: (r) => {
      if (r.result === "valid") {
        setDoorResult({
          kind: "valid",
          text: `✓ Valid. Welcome in, ${r.holderName}. Proof of attendance collectible minted.`,
        });
      } else if (r.result === "already_used") {
        setDoorResult({
          kind: "already_used",
          text: `Already used. This ticket (${r.holderName}) was scanned before.`,
        });
      } else if (r.result === "queued") {
        setDoorResult({
          kind: "queued",
          text: "Queued offline. It will be checked against your Doorlist tickets on sync.",
        });
      } else {
        setDoorResult({
          kind: "invalid",
          text: "Invalid. No live ticket with that code for this event.",
        });
      }
    },
    onError: (e) => setDoorResult({ kind: "invalid", text: e.message }),
  });
  const sync = useMutation({
    mutationFn: async () => await api.syncOfflineQueue({ eventId: ev.id }),
    onSuccess: (r) =>
      setSyncMsg(
        r.results.length === 0
          ? "Nothing queued to sync."
          : r.results.map((x) => `${x.ticketCode}: ${x.result}`).join(" · "),
      ),
    onError: (e) => setSyncMsg(e.message),
  });
  const setStatus = useMutation({
    mutationFn: async (status: "settled" | "cancelled" | "live") =>
      await api.setEventStatus({ eventId: ev.id, status }),
    onError: () => {},
  });

  const queuedCount = (queueQ.data?.items ?? []).filter(
    (i) => i.result === "queued",
  ).length;

  return (
    <div>
      <SectionTitle>{ev.title} dashboard</SectionTitle>
      {s ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ["Tickets sold", String(s.sold)],
            ["Revenue", fmtTari(s.revenueTari)],
            ["Checked in", String(s.checkedIn)],
            [
              "Refunds",
              `${s.refundedCount} (${fmtTari(s.refundedTari)})`,
            ],
          ].map(([label, value]) => (
            <div
              key={label}
              className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3"
            >
              <p className="text-xs font-semibold text-[var(--dim)]">{label}</p>
              <p className="dl-num font-display mt-1 text-lg font-bold">{value}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-[var(--dim)]">Loading dashboard…</p>
      )}
      <SectionTitle>Door mode</SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm text-[var(--dim)]">
          Scan the QR, or type the code printed under it. Both check the
          same ticket.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          Check in on Tari is not ready yet: it needs a ticket proof
          step that is not verified. The door scan here records the
          check in in the app.
        </p>
        <p className="mt-2 text-xs text-[var(--dim)]">
          {esmeraldaEpoch !== null && esmeraldaEpoch < readDemoEventEpoch()
            ? "The event has not started on Tari yet, but the scan above still records the check in in the app."
            : "Not available yet. The scan above is the door check in."}
        </p>
        <div className="mt-3">
          {scanning ? (
            <div>
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full rounded-2xl border border-[var(--border)] bg-black"
                style={{ maxHeight: 320 }}
                aria-label="Camera view for scanning a ticket QR code"
              />
              <button
                type="button"
                aria-label="Stop the QR camera scanner"
                onClick={stopScanner}
                className="dl-press mt-2 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
              >
                Stop camera
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-label="Scan a ticket QR code with the camera"
              onClick={startScanner}
              className="dl-press rounded-full px-5 py-2.5 text-sm font-bold"
              style={{ background: "var(--plum)", color: "#f6f1e7" }}
            >
              Scan QR with camera
            </button>
          )}
          {scanNote && (
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]" role="status">
              {scanNote}
            </p>
          )}
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            {...FIELDS.checkIn.ticketCode}
            aria-label="Ticket code to check at the door"
            placeholder="DLXXXXXXXX"
            value={doorCode}
            onChange={(e) => setDoorCode(e.target.value)}
            className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-sm font-bold tracking-wider uppercase"
          />
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              aria-label="Offline door mode. Queue scans when there is no signal"
              checked={offline}
              onChange={(e) => setOffline(e.target.checked)}
              className="h-5 w-5"
            />
            Offline mode
          </label>
          <button
            type="button"
            aria-label="Check this ticket at the door"
            disabled={checkIn.isPending}
            onClick={() => {
              if (!doorCode.trim()) {
                setDoorError("Enter a ticket code first. It is printed under the QR on the ticket.");
                return;
              }
              setDoorError("");
              checkIn.mutate(doorCode.trim());
            }}
            className="rounded-full px-5 py-2 text-sm font-bold"
            style={{ background: "var(--accent)", color: "#fff" }}
          >
            {checkIn.isPending ? "Checking…" : offline ? "Queue scan" : "Scan / check"}
          </button>
        </div>
        {doorError && <p className="mt-2 text-sm font-medium text-[var(--accent-text)]">{doorError}</p>}
        {doorResult && (
          <p
            className="mt-3 rounded-2xl px-4 py-3 font-display text-lg font-bold"
            style={{
              background:
                doorResult.kind === "valid"
                  ? "var(--lime-bright)"
                  : doorResult.kind === "queued"
                    ? "var(--surface-2)"
                    : doorResult.kind === "already_used"
                      ? "#ffd166"
                      : "var(--accent)",
              color: doorResult.kind === "invalid" ? "#fff" : "#14101f",
            }}
            role="status"
          >
            {doorResult.text}
          </p>
        )}
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-bold">
              Offline queue ({queuedCount} waiting)
            </p>
            <button
              type="button"
              aria-label="Sync the offline door queue now"
              disabled={sync.isPending}
              onClick={() => sync.mutate()}
              className="rounded-full px-3 py-1.5 text-xs font-bold"
              style={{ background: "var(--plum)", color: "#f6f1e7" }}
            >
              {sync.isPending ? "Syncing…" : "Sync now"}
            </button>
          </div>
          {syncMsg && <p className="mt-2 text-sm font-medium">{syncMsg}</p>}
          <div className="mt-2 space-y-1">
            {(queueQ.data?.items ?? []).slice(0, 8).map((i) => (
              <p key={i.id} className="text-sm text-[var(--dim)]">
                {i.ticketCode} · {i.result} · queued {fmtTime(i.queuedAt)}
              </p>
            ))}
          </div>
          <p className="mt-2 text-xs text-[var(--dim)]">
            Offline scans queue on this device and are checked against
            your Doorlist tickets when signal returns. A double scan or a
            refunded ticket is caught at sync.
          </p>
        </div>
      </div>

      <SectionTitle>Claim links (no wallet needed)</SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm text-[var(--dim)]">
          One link gives one person one ticket. No wallet needed.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {ev.types.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-label={`Create a claim link for ${t.name}`}
              disabled={createLink.isPending}
              onClick={() => createLink.mutate(t.id)}
              className="rounded-full border border-[var(--border)] px-3 py-2 text-sm font-bold"
            >
              + Link for {t.name}
            </button>
          ))}
        </div>
        {linkMsg && <p className="mt-2 text-sm font-medium">{linkMsg}</p>}
        <div className="mt-3 space-y-1.5">
          {(linksQ.data?.links ?? []).map((l) => {
            const typeName =
              ev.types.find((t) => t.id === l.ticketTypeId)?.name ?? "Ticket";
            return (
              <p key={l.id} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm">
                <strong>{l.code}</strong> · {typeName} ·{" "}
                {l.used ? `used by ${l.usedBy}` : "unused, ready to send"}
              </p>
            );
          })}
          {(linksQ.data?.links ?? []).length === 0 && (
            <p className="text-sm text-[var(--dim)]">No claim links yet.</p>
          )}
        </div>
      </div>


      {s && (
        <>
          <SectionTitle>Revenue vault</SectionTitle>
          <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-sm text-[var(--dim)]">
              Ticket money sits in the vault until you settle, after
              refunds.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 min-[480px]:grid-cols-3">
              {[
                ["Taken in", fmtTari(s.revenueTari + s.refundedTari)],
                ["Refunds paid back", fmtTari(s.refundedTari)],
                ["Sitting in the vault", fmtTari(s.revenueTari)],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="rounded-2xl bg-[var(--surface-2)] p-3"
                >
                  <p className="text-xs font-semibold text-[var(--dim)]">
                    {label}
                  </p>
                  <p className="dl-num font-display mt-1 text-lg font-bold">{value}</p>
                </div>
              ))}
            </div>
            <div className="mt-3 border-t border-[var(--border)] pt-3">
              <p className="text-sm font-bold">Settle split</p>
              <p className="mt-1 text-sm">
                Fixed at creation and cannot change: {ev.organiserName} (
                {ev.organiserBps / 100}%):{" "}
                <strong>{fmtTari(s.organiserDueTari)}</strong> ·{" "}
                {ev.venuePartner || "Venue"} ({ev.venueBps / 100}%):{" "}
                <strong>{fmtTari(s.venueDueTari)}</strong>
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {s.status === "live" && (
                  <>
                    <button
                      type="button"
                      aria-label={`Settle ${ev.title} and pay out the split`}
                      onClick={() => setStatus.mutate("settled")}
                      className="rounded-full px-4 py-2 text-sm font-bold"
                      style={{ background: "var(--accent)", color: "#fff" }}
                    >
                      Settle now
                    </button>
                    <button
                      type="button"
                      aria-label={`Cancel ${ev.title}`}
                      onClick={() => setStatus.mutate("cancelled")}
                      className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
                    >
                      Cancel event
                    </button>
                  </>
                )}
                {s.status !== "live" && (
                  <p className="text-sm">
                    Status: <strong>{s.status}</strong>
                    {s.status === "settled" &&
                      ". The split above is what each side is due."}
                  </p>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      <SectionTitle>Resale and split buys</SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm">
          <strong>Split buys.</strong>{" "}
          {(orgSplitsQ.data?.splits ?? []).length === 0
            ? "None yet."
            : (orgSplitsQ.data?.splits ?? []).map((sp) => (
                <span key={sp.id}>
                  {sp.title} · {sp.shares.filter((x) => x.paid).length} of{" "}
                  {sp.shares.length} shares paid · {sp.status}
                  {sp.expiresAt && sp.status === "open"
                    ? ` · runs out ${fmtDate(sp.expiresAt)}`
                    : ""}
                </span>
              ))}
        </p>
        <p className="mt-2 text-sm">
          <strong>Resale.</strong>{" "}
          {(orgMarketQ.data?.listings ?? []).filter(
            (l) => l.eventId === ev.id && l.status === "open",
          ).length}{" "}
          listed now,{" "}
          {(orgMarketQ.data?.listings ?? []).filter(
            (l) => l.eventId === ev.id && l.status === "sold",
          ).length}{" "}
          sold, each at or under the price it was bought for.
        </p>
      </div>

    </div>
  );
}

function LaunchChecklist() {
  const listQ = useQuery({
    queryKey: ["checklist"],
    queryFn: () => api.listChecklist({}),
  });
  const items = listQ.data?.items ?? [];
  const [notes, setNotes] = useState<Record<string, string>>({});
  const setItem = useMutation({
    mutationFn: async (args: {
      itemKey: string;
      label: string;
      done: boolean;
      note: string;
    }) => await api.setChecklistItem(args),
    onError: () => {},
  });
  const doneCount = CHECKLIST_DEFS.filter((d) =>
    items.some((i) => i.itemKey === d.key && i.done),
  ).length;

  return (
    <>
      <SectionTitle>
        Event day checklist ({doneCount}/{CHECKLIST_DEFS.length})
      </SectionTitle>
      <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="text-sm text-[var(--dim)]">
          Steps for running your event. Tick each one as you do it and
          keep a short note beside it.
        </p>
        <div className="mt-3 space-y-3">
          {CHECKLIST_DEFS.map((d) => {
            const item = items.find((i) => i.itemKey === d.key);
            const done = item?.done ?? false;
            const note = notes[d.key] ?? item?.note ?? "";
            return (
              <div key={d.key} className="border-t border-[var(--border)] pt-3 first:border-0 first:pt-0">
                <label className="flex min-h-11 cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    aria-label={d.label}
                    checked={done}
                    onChange={(e) =>
                      setItem.mutate({
                        itemKey: d.key,
                        label: d.label,
                        done: e.target.checked,
                        note,
                      })
                    }
                    className="mt-1 h-5 w-5 shrink-0"
                  />
                  <span>
                    <span
                      className="text-sm font-semibold"
                      style={{
                        textDecoration: done ? "line-through" : undefined,
                      }}
                    >
                      {d.label}
                    </span>
                    <span className="block text-xs text-[var(--dim)]">{d.hint}</span>
                  </span>
                </label>
                <div className="mt-1.5 flex gap-2 pl-8">
                  <input
                    {...FIELDS.setChecklistItem.note}
                    aria-label={`Note for: ${d.label}`}
                    placeholder="Note (time, count, anything to remember…)"
                    value={note}
                    onChange={(e) =>
                      setNotes((n) => ({ ...n, [d.key]: e.target.value }))
                    }
                    className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm"
                  />
                  <button
                    type="button"
                    aria-label={`Save the note for: ${d.label}`}
                    onClick={() =>
                      setItem.mutate({
                        itemKey: d.key,
                        label: d.label,
                        done,
                        note,
                      })
                    }
                    className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold"
                  >
                    Save note
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

function HonestLimits() {
  return (
    <section className="mt-6 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <h3 className="font-display text-base font-semibold">
        How it works
      </h3>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed">
        <li>
          Your events, tickets, claim links, refunds, split buys and door
          scans are saved in Doorlist. When a buyer pays with a linked Tari
          wallet, that payment goes through Sapient and its transaction id
          is printed on the ticket.
        </li>
        <li>
          The price on a ticket is fixed at the moment it is bought. The
          money figure beside it is the equivalent you quoted when you set
          the price.
        </li>
        <li>
          At the door, scan the QR on each ticket. A ticket that was
          already scanned, refunded or resold shows that straight away.
          With no signal, turn on offline mode: scans queue on the phone
          and are checked when the signal returns.
        </li>
        <li>
          Resale inside Doorlist is capped at the price the ticket was
          bought for. Nobody is ever shown a public list of who is going:
          the event page shows totals only, and people appear by name only
          when they choose to.
        </li>
      </ul>
    </section>
  );
}

/* ---------------- Create event ---------------- */

function CreateEvent({
  profile,
  onClose,
  onCreated,
}: {
  profile: ProfileT | null;
  onClose: () => void;
  onCreated: (id: number) => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<CategoryKey>("nightlife");
  const [cover, setCover] = useState<CoverKey>("night");
  const pickCategory = (key: CategoryKey) => {
    setCategory(key);
    const match = CATEGORIES.find((c) => c.key === key);
    if (match) setCover(match.cover);
  };
  const [date, setDate] = useState("");
  const [time, setTime] = useState("19:00");
  const [timezone, setTimezone] = useState("");
  const [venueName, setVenueName] = useState("");
  const [address, setAddress] = useState("");
  const [locality, setLocality] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [entrance, setEntrance] = useState("");
  const [zone, setZone] = useState("");
  const [capacity, setCapacity] = useState(100);
  const [organiserName, setOrganiserName] = useState(profile?.displayName ?? "");
  const [venuePartner, setVenuePartner] = useState("");
  const [organiserPct, setOrganiserPct] = useState(80);
  const [cutoff, setCutoff] = useState(24);
  const [types, setTypes] = useState([
    { name: "General", price: "10", fiat: "", qty: 50 },
  ]);
  const [error, setError] = useState("");

  const create = useMutation({
    mutationFn: async () => {
      const startsAt = new Date(`${date}T${time || "19:00"}`);
      return await api.createEvent({
        title: title.trim(),
        description: description.trim(),
        cover,
        category,
        startsAt: startsAt.toISOString(),
        timezone: timezone.trim(),
        venueName: venueName.trim(),
        address: address.trim(),
        locality: locality.trim(),
        lat: lat.trim() ? Number(lat) : null,
        lng: lng.trim() ? Number(lng) : null,
        entrance: entrance.trim(),
        zone: zone.trim(),
        capacity,
        organiserName: organiserName.trim(),
        venuePartner: venuePartner.trim(),
        organiserBps: Math.round(organiserPct * 100),
        refundCutoffHours: cutoff,
        types: types.map((t) => ({
          name: t.name.trim(),
          priceTari: Number(t.price) || 0,
          fiatLabel: t.fiat.trim(),
          quantity: Number(t.qty) || 1,
        })),
      });
    },
    onSuccess: (r) => onCreated(r.id),
    onError: (e) => setError(e.message),
  });

  const inputCls =
    "w-full rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm";
  const labelCls = "block text-xs font-bold text-[var(--dim)] mb-1";

  return (
    <div className="dl-sheet fixed inset-0 z-40 overflow-y-auto bg-[var(--bg)]">
      <div className="mx-auto max-w-2xl px-4 pb-16">
        <div className="flex items-center justify-between pt-safe">
          <h2 className="font-display mt-3 text-2xl font-bold">Create an event</h2>
          <button
            type="button"
            aria-label="Cancel creating an event"
            onClick={onClose}
            className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-semibold"
          >
            Cancel
          </button>
        </div>
        <p className="text-sm text-[var(--dim)]">
          Two minutes, one link to share. Split shares and the refund cutoff
          are fixed at creation and cannot be changed later.
        </p>

        <div className="mt-4 space-y-4">
          <div>
            <label className={labelCls} htmlFor="ce-title">Event name</label>
            <input id="ce-title" {...FIELDS.createEvent.title} placeholder="Rooftop Sessions Vol. 1" value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ce-desc">Description</label>
            <textarea id="ce-desc" {...FIELDS.createEvent.description} rows={3} placeholder="What is it about? Who is it for?" value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} />
          </div>
          <div>
            <span className={labelCls}>What kind of event is it?</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Event kind">
              {CATEGORIES.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  aria-label={`Set the event kind to ${c.label}`}
                  aria-pressed={category === c.key}
                  onClick={() => pickCategory(c.key)}
                  className="dl-press rounded-full border px-3 py-1.5 text-xs font-bold"
                  style={
                    category === c.key
                      ? { background: "var(--plum)", color: "#f6f1e7", borderColor: "var(--plum)" }
                      : { background: "var(--surface)", color: "var(--dim)", borderColor: "var(--border)" }
                  }
                >
                  {c.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-[var(--dim)]">
              Picking a kind sets the cover art to match. You can change the
              cover below.
            </p>
          </div>
          <div>
            <span className={labelCls}>Cover art</span>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
              {(Object.keys(COVERS) as CoverKey[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-label={`Use the ${k} cover illustration`}
                  aria-pressed={cover === k}
                  onClick={() => setCover(k)}
                  className="overflow-hidden rounded-2xl"
                  style={{
                    outline: cover === k ? "3px solid var(--accent)" : "none",
                  }}
                >
                  <img src={COVERS[k]} alt="" className="h-16 w-full object-cover" loading="lazy" decoding="async" />
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="ce-date">Date</label>
              <input id="ce-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ce-time">Start time</label>
              <input id="ce-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="ce-tz">Timezone label (e.g. WAT, GMT, PST)</label>
            <input id="ce-tz" {...FIELDS.createEvent.timezone} placeholder="WAT" value={timezone} onChange={(e) => setTimezone(e.target.value)} className={inputCls} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="ce-venue">Venue name</label>
              <input id="ce-venue" {...FIELDS.createEvent.venueName} placeholder="The Rooftop, Yaba" value={venueName} onChange={(e) => setVenueName(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ce-locality">Area / city</label>
              <input id="ce-locality" {...FIELDS.createEvent.locality} placeholder="Lagos" value={locality} onChange={(e) => setLocality(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="ce-address">Street address</label>
            <input id="ce-address" {...FIELDS.createEvent.address} placeholder="12 Adeola Odeku Street" value={address} onChange={(e) => setAddress(e.target.value)} className={inputCls} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="ce-lat">Latitude (optional, for the map pin)</label>
              <input id="ce-lat" {...FIELDS.createEvent.lat} inputMode="decimal" placeholder="6.4281" value={lat} onChange={(e) => setLat(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ce-lng">Longitude (optional)</label>
              <input id="ce-lng" {...FIELDS.createEvent.lng} inputMode="decimal" placeholder="3.4219" value={lng} onChange={(e) => setLng(e.target.value)} className={inputCls} />
            </div>
          </div>
          <p className="-mt-2 text-xs text-[var(--dim)]">
            Only add coordinates you know are right. A wrong pin is worse
            than no pin. Without them the event still lists with directions
            by address.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="ce-entrance">Entrance / gate</label>
              <input id="ce-entrance" {...FIELDS.createEvent.entrance} placeholder="Gate B, side entrance on Allen Ave" value={entrance} onChange={(e) => setEntrance(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ce-zone">Inside guidance</label>
              <input id="ce-zone" {...FIELDS.createEvent.zone} placeholder="Up the stairs, zone 2 wristbands" value={zone} onChange={(e) => setZone(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls} htmlFor="ce-cap">Capacity</label>
              <input id="ce-cap" {...FIELDS.createEvent.capacity} type="number" value={capacity} onChange={(e) => setCapacity(Number(e.target.value) || 1)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ce-cutoff">Refund cutoff (hours before the start)</label>
              <input id="ce-cutoff" {...FIELDS.createEvent.refundCutoffHours} type="number" value={cutoff} onChange={(e) => setCutoff(Number(e.target.value) || 0)} className={inputCls} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor="ce-org">Organiser name (you)</label>
              <input id="ce-org" {...FIELDS.createEvent.organiserName} value={organiserName} onChange={(e) => setOrganiserName(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="ce-partner">Venue partner (for the settle split)</label>
              <input id="ce-partner" {...FIELDS.createEvent.venuePartner} placeholder="Venue name" value={venuePartner} onChange={(e) => setVenuePartner(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="ce-split">
              Organiser share of the settle split: {organiserPct}% · venue gets {100 - organiserPct}%
            </label>
            <input id="ce-split" type="range" min={0} max={100} step={1} value={organiserPct} onChange={(e) => setOrganiserPct(Number(e.target.value))} className="w-full" />
          </div>

          <div>
            <span className={labelCls}>Ticket types</span>
            <div className="space-y-2">
              {types.map((t, i) => (
                <div key={i} className="grid grid-cols-2 gap-2 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-4">
                  <input aria-label={`Ticket type ${i + 1} name`} placeholder="Name" value={t.name} onChange={(e) => setTypes((ts) => ts.map((x, xi) => (xi === i ? { ...x, name: e.target.value } : x)))} className={inputCls} />
                  <input aria-label={`Ticket type ${i + 1} price in TARI`} type="number" min={0} step="0.01" placeholder="TARI" value={t.price} onChange={(e) => setTypes((ts) => ts.map((x, xi) => (xi === i ? { ...x, price: e.target.value } : x)))} className={inputCls} />
                  <input aria-label={`Ticket type ${i + 1} fiat equivalent label`} placeholder="Fiat ≈ (e.g. $8)" value={t.fiat} onChange={(e) => setTypes((ts) => ts.map((x, xi) => (xi === i ? { ...x, fiat: e.target.value } : x)))} className={inputCls} />
                  <input aria-label={`Ticket type ${i + 1} quantity`} type="number" min={1} placeholder="Qty" value={t.qty} onChange={(e) => setTypes((ts) => ts.map((x, xi) => (xi === i ? { ...x, qty: Number(e.target.value) || 1 } : x)))} className={inputCls} />
                </div>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              {types.length < 6 && (
                <button type="button" aria-label="Add another ticket type" onClick={() => setTypes((ts) => [...ts, { name: "", price: "0", fiat: "", qty: 20 }])} className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold">
                  + Ticket type
                </button>
              )}
              {types.length > 1 && (
                <button type="button" aria-label="Remove the last ticket type" onClick={() => setTypes((ts) => ts.slice(0, -1))} className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold">
                  Remove last
                </button>
              )}
            </div>
          </div>

          {error && <p className="text-sm font-medium text-[var(--accent-text)]">{error}</p>}
          <button
            type="button"
            aria-label="Publish this event to the board"
            disabled={create.isPending}
            onClick={() => {
              if (!title.trim()) return setError("Give the event a name.");
              if (!date) return setError("Pick the event date.");
              if (!venueName.trim()) return setError("Add the venue name.");
              if (!organiserName.trim()) return setError("Add the organiser name.");
              if (types.some((t) => !t.name.trim())) return setError("Every ticket type needs a name.");
              if ((lat.trim() === "") !== (lng.trim() === "")) return setError("Add both latitude and longitude for a map pin, or neither.");
              if (lat.trim() && (Number.isNaN(Number(lat)) || Number.isNaN(Number(lng)))) return setError("Those coordinates do not look like numbers.");
              setError("");
              create.mutate();
            }}
            className="w-full rounded-full py-3 text-base font-bold"
            style={{ background: "var(--accent)", color: "#fff" }}
          >
            {create.isPending ? "Publishing…" : "Publish to the board"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Sapient wallet connection ----------------
   Doorlist is a web app, so no wallet lives inside it and it cannot
   see inside Sapient either. The official Tari connector bridges the
   two: the Sapient extension answers in this browser, Tari Universe
   answers inside its own frame, and Sapient for Android answers over
   WalletConnect, which this page switches on in index.html. This
   panel detects which of those can reach the page right now, runs
   the real connect handshake, offers address entry by hand for
   anyone whose wallet cannot pair, and disconnects cleanly. An
   address counts as connected only once it is saved on the account
   by one of those flows, and the 25% wallet price follows the saved
   flag, never the detection. */

function WalletConnectPanel({
  profile,
  onGuide,
}: {
  profile: ProfileT | null;
  onGuide: () => void;
}) {
  const queryClient = useQueryClient();
  const [detection, setDetection] = useState<TariDetection | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const runDetection = async () => {
    setChecking(true);
    try {
      setDetection(await detectTariWallet());
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    void runDetection();
    // Detection runs once when the panel opens; Check again reruns it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const link = useMutation({
    // Security fix chain 2026-11-29 (C2): linking takes the wallet's
    // ownership proof. A pasted address alone can no longer link —
    // only Sapient proving the wallet can.
    mutationFn: async (v: ProvenWalletConn) =>
      await api.connectWallet({
        accountId: profile?.accountId ?? 0,
        walletAddress: v.walletAddress,
        network: v.network,
        challenge: v.challenge,
        publicNonce: v.publicNonce,
        signature: v.signature,
      }),
    onSuccess: () => {
      setMsg(
        "Connected. Sapient approved the link, and this address is now the wallet on your account: tickets you pay for with it cost 25% less, and you can sign in with it.",
      );
      queryClient.invalidateQueries({ queryKey: ["profile"] });
    },
    onError: (e) => setMsg(e.message),
  });
  const unlink = useMutation({
    mutationFn: async () =>
      await api.disconnectWallet({ accountId: profile?.accountId ?? 0 }),
    onSuccess: () => {
      setMsg("Wallet disconnected. The address is off your account and the wallet price no longer applies. Your tickets and account stay exactly as they are.");
      queryClient.invalidateQueries({ queryKey: ["profile"] });
    },
    onError: (e) => setMsg(e.message),
  });

  const connect = async () => {
    if (!profile?.accountId) {
      setMsg("Join with an account first, then connect your wallet here.");
      return;
    }
    setMsg("");
    setBusy(true);
    try {
      const w = await connectSapientWalletProven();
      link.mutate(w);
    } catch (e) {
      setMsg(walletErrorText(e, "connect"));
    } finally {
      setBusy(false);
      void runDetection();
    }
  };

  const disconnect = async () => {
    if (!profile?.accountId) return;
    setMsg("");
    await disconnectSapientWallet();
    unlink.mutate();
  };

  const detectionText = checking
    ? "Looking for Sapient on this device…"
    : !detection
      ? "Wallet status not checked yet."
      : detection.state === "connected"
        ? "Sapient is already talking to this page. Tap Connect and it links to your account."
        : detection.state === "available" && detection.transport === "embedded"
          ? "You are inside Tari Universe, so its wallet is right here. Tap Connect to link it."
          : detection.state === "available" && detection.transport === "extension"
            ? "Sapient is installed in this browser and ready. Tap Connect and approve inside Sapient."
            : detection.state === "available"
              ? "A Tari wallet is present on this page. Tap Connect to link it."
              : detection.state === "pairing"
                ? "No wallet lives inside this web page, and that is normal. Tap Connect and Doorlist pairs with Sapient on a phone: on this phone Sapient opens for your approval, and on a computer a code appears for a phone to scan."
                : "No Tari wallet can reach this page right now. The guide below shows how to get Sapient.";

  return (
    <div className="mt-3 border-t border-[var(--border)] pt-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold">Sapient wallet</p>
        {profile?.walletConnected ? (
          <Chip tone="lime">Connected</Chip>
        ) : (
          <Chip>Not connected</Chip>
        )}
      </div>

      {profile?.walletConnected ? (
        <>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            Your Sapient wallet is connected to this account.
          </p>
          <p className="mt-2 rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-sm break-all">
            {profile.walletAddress}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            {profile.walletNetwork ? `Network ${profile.walletNetwork}. ` : ""}
            Tickets you pay for with this wallet cost 25% less, and you can
            sign in with it. Doorlist remembers this link on your account.
            When you pay, Sapient still opens to approve that one payment.
          </p>
          <span className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              aria-label="Disconnect your Sapient wallet from Doorlist"
              disabled={unlink.isPending}
              onClick={() => void disconnect()}
              className="dl-press rounded-full border px-4 py-2 text-sm font-bold"
              style={{ borderColor: "var(--accent)", color: "var(--accent-text)" }}
            >
              {unlink.isPending ? "Disconnecting…" : "Disconnect wallet"}
            </button>
            <button
              type="button"
              aria-label="Relink your Sapient wallet"
              disabled={busy || link.isPending}
              onClick={() => void connect()}
              className="dl-press rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
            >
              {busy || link.isPending ? "Linking…" : "Relink wallet"}
            </button>
          </span>
        </>
      ) : (
        <>
          <p className="mt-2 flex items-start gap-2 text-sm leading-relaxed text-[var(--dim)]">
            <span
              aria-hidden="true"
              className="dl-live-dot mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full"
              style={{
                background:
                  detection?.state === "connected" || detection?.state === "available"
                    ? "var(--lime)"
                    : detection?.state === "pairing"
                      ? "#e9b32c"
                      : "var(--accent)",
              }}
            />
            <span>{detectionText}</span>
          </p>
          <div className="mt-3 space-y-2 rounded-2xl bg-[var(--surface-2)] px-3 py-3 text-sm leading-relaxed">
            <p className="font-bold">How connecting works here</p>
            <p>
              Doorlist is a web app. It cannot see inside Sapient, and
              Sapient never hands over your keys. Connecting only shares
              your wallet address, it moves no money, and every payment
              still opens its own approval inside Sapient.
            </p>
            <p>
              There are two ways in. Connect through Sapient in this
              browser. Pair with Sapient on a phone, by the Open Sapient
              button on the phone itself or by a code a phone can scan.
            </p>
            <p>
              Connecting through Sapient proves the wallet is yours,
              because Sapient asks you to approve a proof only your
              wallet can sign. An address typed in by hand proves
              nothing, so Doorlist no longer takes one.
            </p>
          </div>
          <span className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              aria-label="Connect wallet"
              disabled={busy || link.isPending}
              onClick={() => void connect()}
              className="dl-press rounded-full px-4 py-2 text-sm font-bold"
              style={{ background: "var(--plum)", color: "#f6f1e7" }}
            >
              {busy || link.isPending ? "Opening Sapient…" : "Connect wallet"}
            </button>
            <button
              type="button"
              aria-label="Check for a Sapient wallet again"
              disabled={checking}
              onClick={() => void runDetection()}
              className="dl-press rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
            >
              {checking ? "Checking…" : "Check again"}
            </button>
          </span>
        </>
      )}
      {msg && (
        <p className="mt-2 text-sm font-medium" role="status">
          {msg}
        </p>
      )}
      <span className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          aria-label="Open the guide to getting a Tari wallet"
          onClick={onGuide}
          className="dl-press rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
        >
          How to get a wallet
        </button>
      </span>
    </div>
  );
}

/* ---------------- Profile / avatar studio ---------------- */

function ProfileSheet({
  profile,
  onClose,
  onSignedOut,
  onGuide,
}: {
  profile: ProfileT | null;
  onClose: () => void;
  onSignedOut?: () => void;
  onGuide: () => void;
}) {
  const [displayName, setDisplayName] = useState(profile?.displayName ?? "");
  const [handle, setHandle] = useState(profile?.handle ?? "");
  const [style, setStyle] = useState<AvatarStyle>(profile?.avatarStyle ?? "m-classic");
  const [gender, setGender] = useState<AvatarGender>(
    profile?.avatarGender ?? avatarGenderOf(profile?.avatarStyle ?? "m-classic"),
  );
  const pickGender = (g: AvatarGender) => {
    setGender(g);
    if (style !== "upload" && avatarGenderOf(style) !== g) {
      setStyle(AVATAR_LOOKS[g][0]?.key ?? "m-classic");
    }
  };
  const [hue, setHue] = useState(profile?.avatarHue ?? 265);
  const [uploadPhoto, setUploadPhoto] = useState<{
    dataBase64: string;
    mimeType: string;
    previewUrl: string;
  } | null>(null);
  // Security fix chain 2026-11-29 (H8): the avatar frame is earned,
  // never picked. It is set by the server when a Soon quest is
  // claimed and shown here read-only; the picker that used to let
  // any member set any frame, including VIP, is gone.
  const earnedFrame = profile?.frame ?? "none";
  const [showOnMap, setShowOnMap] = useState(profile?.showOnMap ?? false);
  const [showInChat, setShowInChat] = useState(profile?.showInChat ?? true);
  const [error, setError] = useState("");
  const [authMsg, setAuthMsg] = useState("");
  const queryClient = useQueryClient();
  const signOut = useMutation({
    mutationFn: async () => await api.signOut({}),
    onSuccess: () => {
      clearSessionToken();
      queryClient.invalidateQueries({ queryKey: ["profile"] });
      onSignedOut?.();
      onClose();
    },
    onError: (e) => setAuthMsg(e.message),
  });
  // Signed in devices (multi-session, migration 0017): every device
  // that signed in since the change lists here, newest first. A
  // device signed in before the change has no row, so it appears
  // only after it signs in again.
  const sessionsQ = useQuery({
    queryKey: ["sessions"],
    queryFn: () => api.listMySessions({}),
  });
  const [sessionsMsg, setSessionsMsg] = useState("");
  const revokeSession = useMutation({
    mutationFn: async (sessionId: string) =>
      await api.revokeSession({ sessionId }),
    onSuccess: (_data, sessionId) => {
      const revokedCurrent = sessionsQ.data?.sessions.find(
        (s) => s.id === sessionId,
      )?.current;
      if (revokedCurrent) {
        clearSessionToken();
        queryClient.invalidateQueries({ queryKey: ["profile"] });
        onSignedOut?.();
        onClose();
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
    },
    onError: (e) => setSessionsMsg(e.message),
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState("");
  const deleteAccount = useMutation({
    mutationFn: async () => await api.deleteAccount({}),
    onSuccess: () => {
      clearSessionToken();
      queryClient.invalidateQueries({ queryKey: ["profile"] });
      onSignedOut?.();
      onClose();
    },
    onError: (e) => setDeleteMsg(e.message),
  });
  const save = useMutation({
    mutationFn: async () =>
      await api.saveProfile({
        displayName: displayName.trim(),
        handle: handle.trim(),
        avatarStyle: style,
        avatarGender: gender,
        avatarHue: hue,
        showOnMap,
        showInChat,
        avatarImageDataBase64: uploadPhoto?.dataBase64 ?? "",
        avatarImageMimeType: uploadPhoto?.mimeType ?? "",
      }),
    onSuccess: () => onClose(),
    onError: (e) => setError(e.message),
  });

  const inputCls =
    "w-full rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm";

  return (
    <div className="dl-sheet fixed inset-0 z-40 overflow-y-auto bg-[var(--bg)]">
      <div className="mx-auto max-w-xl px-4 pb-16">
        <div className="flex items-center justify-between pt-safe">
          <h2 className="font-display mt-3 text-2xl font-bold">Avatar studio</h2>
          <button
            type="button"
            aria-label="Close the avatar studio"
            onClick={onClose}
            className="mt-3 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-sm font-semibold"
          >
            Close
          </button>
        </div>

        <div
          className="mt-4 flex flex-col items-center dl-zoom rounded-3xl p-6"
          style={{ background: "var(--plum)" }}
        >
          <Avatar
            name={displayName || "You"}
            style={style}
            hue={hue}
            frame={earnedFrame}
            size={96}
            going
            imageUrl={profile?.avatarImageUrl ?? ""}
            previewUrl={uploadPhoto?.previewUrl ?? ""}
          />
          <p className="font-display mt-3 text-xl font-bold" style={{ color: "#f6f1e7" }}>
            {displayName || "Your name"}
          </p>
          <p className="text-sm" style={{ color: "var(--lav)" }}>
            {handle ? `@${handle}` : "no handle"} ·{" "}
            {gender === "female" ? "Female" : "Male"} ·{" "}
            {AVATAR_STYLE_LABEL[style] ?? style} style
            {earnedFrame !== "none" && ` · ${earnedFrame} frame`}
          </p>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-bold text-[var(--dim)]" htmlFor="pf-name">
              Nickname (pseudonymous is fine. It is all anyone sees)
            </label>
            <input id="pf-name" {...FIELDS.saveProfile.displayName} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="e.g. Raven" className={inputCls} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-bold text-[var(--dim)]" htmlFor="pf-handle">
              User tag: how friends find you, and how you log back in
            </label>
            <input id="pf-handle" {...FIELDS.saveProfile.handle} value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="raven_nights" className={inputCls} />
          </div>
          <div>
            <span className="mb-1 block text-xs font-bold text-[var(--dim)]">Avatar</span>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Choose a male or female avatar">
              {AVATAR_GENDERS.map((g) => (
                <button
                  key={g.key}
                  type="button"
                  aria-label={`Use a ${g.label} avatar`}
                  aria-pressed={gender === g.key}
                  onClick={() => pickGender(g.key)}
                  className="dl-press rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold"
                  style={{
                    outline: gender === g.key ? "3px solid var(--accent)" : "none",
                  }}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {AVATAR_LOOKS[gender].map((look) => (
                <button
                  key={look.key}
                  type="button"
                  aria-label={`Use the ${look.label} avatar style`}
                  aria-pressed={style === look.key}
                  onClick={() => setStyle(look.key)}
                  className="flex flex-col items-center gap-1 dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3"
                  style={{
                    outline: style === look.key ? "3px solid var(--accent)" : "none",
                  }}
                >
                  <Avatar name={displayName || "You"} style={look.key} hue={hue} size={44} imageUrl={look.key === "upload" ? (profile?.avatarImageUrl ?? "") : ""} previewUrl={look.key === "upload" ? (uploadPhoto?.previewUrl ?? "") : ""} />
                  <span className="text-xs font-bold">{look.label}</span>
                </button>
              ))}
            </div>
            {style === "upload" && (
              <UploadPhotoField
                previewUrl={uploadPhoto?.previewUrl ?? ""}
                savedUrl={profile?.avatarImageUrl ?? ""}
                onPhoto={setUploadPhoto}
              />
            )}
            <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
              Every drawn look is its own character, with its own face, hair
              and outfit. Upload shows your own photo instead. Your pick
              shows on your card, in Friends and in chats.
            </p>
          </div>
          {style !== "upload" && (
          <div>
            <label className="mb-1 block text-xs font-bold text-[var(--dim)]" htmlFor="pf-hue">
              Your colour
            </label>
            <input id="pf-hue" type="range" min={0} max={360} value={hue} onChange={(e) => setHue(Number(e.target.value))} className="w-full" />
          </div>
          )}
          <div>
            <p className="mb-1 block text-xs font-bold text-[var(--dim)]">
              Frame: earned, not bought
            </p>
            <p className="text-sm leading-relaxed">
              {earnedFrame === "none"
                ? "No frame yet. Frames are earned at real doors: Soon quests in Tickets, under Play with Soon, turn your check ins and streaks into frames, and a proof of attendance collectible unlocks Gold and VIP."
                : `Your ${earnedFrame} frame, earned at a real door. Soon quests in Tickets, under Play with Soon, earn the next one.`}
            </p>
          </div>
          {error && <p className="text-sm font-medium text-[var(--accent-text)]">{error}</p>}
          <button
            type="button"
            aria-label="Save your profile"
            disabled={save.isPending}
            onClick={() => {
              if (!displayName.trim()) {
                setError("Your profile needs a nickname. A pseudonym is fine.");
                return;
              }
              if (style === "upload" && !uploadPhoto && !profile?.avatarImageUrl) {
                setError("Pick your photo first. Tap Choose a photo above, check the preview, then save.");
                return;
              }
              save.mutate();
            }}
            className="w-full rounded-full py-3 text-base font-bold"
            style={{ background: "var(--accent)", color: "#fff" }}
          >
            {save.isPending ? "Saving…" : "Save profile"}
          </button>
          <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="font-display text-base font-bold">Account &amp; wallet</p>
            <WalletConnectPanel profile={profile} onGuide={onGuide} />
            {authMsg && <p className="mt-2 text-sm font-medium" role="status">{authMsg}</p>}
          </div>
          <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-sm font-bold">Signed in devices</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              These phones stay signed in. Sign out a phone you do not use
              any more.
            </p>
            {sessionsQ.isPending && (
              <p className="mt-2 text-sm text-[var(--dim)]">Loading devices…</p>
            )}
            {sessionsQ.isError && (
              <p className="mt-2 text-sm font-medium" role="status">
                Could not load your devices. Try again in a moment.
              </p>
            )}
            {sessionsQ.data && sessionsQ.data.sessions.length === 0 && (
              <p className="mt-2 text-sm text-[var(--dim)]">
                No devices are listed yet. This phone signed in before this
                list was added, so sign in again to see it here.
              </p>
            )}
            {sessionsQ.data?.sessions.map((s) => (
              <div
                key={s.id}
                className="mt-2 flex min-h-11 items-center justify-between gap-3 border-t border-[var(--border)] pt-2 text-sm"
              >
                <span>
                  <span className="font-bold">{s.deviceLabel}</span>
                  {s.current ? " · This device" : ""}
                  <span className="block text-xs text-[var(--dim)]">
                    Signed in {fmtDate(s.createdAt)}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={`Sign out ${s.deviceLabel}`}
                  disabled={revokeSession.isPending}
                  onClick={() => revokeSession.mutate(s.id)}
                  className="dl-press shrink-0 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
                >
                  Sign out
                </button>
              </div>
            ))}
            {sessionsMsg && (
              <p className="mt-2 text-sm font-medium" role="status">{sessionsMsg}</p>
            )}
          </div>
          <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-sm font-bold">Soon, your door host</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              Soon, the real portrait, stands in the bottom left corner.
              Tap him to make him small or big, tap the blue gem for his
              welcome words.
            </p>
          </div>
          <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-sm font-bold">Privacy: you choose where you show up</p>
            <label className="mt-2 flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm">
              Show my pin on the map for events I am going to
              <input type="checkbox" aria-label="Show my pin on the map" checked={showOnMap} onChange={(e) => setShowOnMap(e.target.checked)} className="h-5 w-5" />
            </label>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 border-t border-[var(--border)] text-sm">
              Appear in event chats under my display name
              <input type="checkbox" aria-label="Appear in event chats" checked={showInChat} onChange={(e) => setShowInChat(e.target.checked)} className="h-5 w-5" />
            </label>
            <p className="mt-1 text-xs text-[var(--dim)]">
              Either way, buying a ticket never puts you on any list. Only
              these switches do.
            </p>
          </div>
          <IndexerStatusStrip />
          <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-sm font-bold">Log out</p>
            <button
              type="button"
              aria-label="Log out of Doorlist on this device"
              disabled={signOut.isPending}
              onClick={() => signOut.mutate()}
              className="dl-press mt-3 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
            >
              {signOut.isPending ? "Logging out…" : "Log out"}
            </button>
          </div>
          <div className="dl-zoom rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-sm font-bold">Delete your account</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              This permanently deletes your Doorlist account, your user tag
              and your profile, and logs this device out. Tickets you already
              bought stay on the door record of their event under your
              nickname, so organisers can still check people in. There is no
              undo.
            </p>
            {!confirmDelete ? (
              <button
                type="button"
                aria-label="Delete your Doorlist account"
                onClick={() => {
                  setDeleteMsg("");
                  setConfirmDelete(true);
                }}
                className="dl-press mt-3 rounded-full border px-4 py-2 text-sm font-bold"
                style={{ borderColor: "var(--accent)", color: "var(--accent-text)" }}
              >
                Delete my account
              </button>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-label="Confirm deleting your Doorlist account for good"
                  disabled={deleteAccount.isPending}
                  onClick={() => deleteAccount.mutate()}
                  className="dl-press rounded-full px-4 py-2 text-sm font-bold"
                  style={{ background: "var(--accent)", color: "#fff" }}
                >
                  {deleteAccount.isPending ? "Deleting…" : "Yes, delete it for good"}
                </button>
                <button
                  type="button"
                  aria-label="Keep your Doorlist account"
                  onClick={() => setConfirmDelete(false)}
                  className="dl-press rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold"
                >
                  Keep my account
                </button>
              </div>
            )}
            {deleteMsg && (
              <p className="mt-2 text-sm font-medium" role="status">
                {deleteMsg}
              </p>
            )}
          </div>
          <PoweredByTari className="pt-2" />
        </div>
      </div>
    </div>
  );
}
