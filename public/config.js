// ─────────────────────────────────────────────────────────────
//  Starting values for the page. Everything here can also be changed
//  live from the settings panel (gear, bottom right), which saves to the
//  worker and overrides this file.
// ─────────────────────────────────────────────────────────────
window.PROFILE = {
  username: "afkp",
  displayName: "afkp",
  uid: "1",
  avatar: "/avatar.webp", // image URL or a file in /public. Empty = generated.
  tagline: "",
  bio: [], // typewriter lines
  location: "nowhere",
  timezone: "", // e.g. "Europe/London". Empty = visitor's local time.

  accent: ["#ff1a3c", "#ff6a00", "#ffffff"], // main, secondary, highlight
  // veins | nebula | warp | grid | rain | aurora | liquid | tunnel | stars | hive | waves | inferno | blobs | void
  background: "veins",
  fx: { scan: true, grain: true, embers: true, tilt: true },
  // Background tuning. 1 = normal; blur is in pixels.
  tune: { speed: 1, bright: 1, zoom: 1, react: 1, mouse: 1, vignette: 0.7, blur: 0 },
  // Strength of the overlays and card effects. 1 = normal, 0 = none.
  amt: { scan: 1, grain: 1, embers: 1, tilt: 1, glow: 1 },

  // Which cards are visible.
  show: {
    uid: true, clock: true, avatar: true, handle: true, bio: true, badges: true,
    socials: true, links: true, player: true, views: true, presence: true, boot: true,
  },

  badges: [], // { icon: "♛", label: "OG" }
  socials: [], // { icon: "discord", label: "Discord", url: "https://discord.gg/invite" }
  links: [], // { title: "YouTube", subtitle: "my channel", url: "https://youtube.com/@you", icon: "youtube" }

  discordId: "", // live presence via Lanyard (join discord.gg/lanyard first)

  // track: phonk | ambient | synthwave | custom | spotify | off.
  // "custom" plays the song uploaded in settings; "spotify" plays the track link below.
  // lyrics: LRC lines like "[00:12.50] words", or plain lines. Shown beside the card.
  music: { track: "phonk", title: "", artist: "", src: "", spotify: "", lyrics: "", lyricOffset: 0 },

  boot: ["establishing connection", "bypassing firewall", "loading profile"],
  enterText: "click to enter",
};
