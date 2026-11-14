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
  // veins | nebula | smoke | magma | storm | silk | ink | web | caustics | galaxy | eclipse | rain | clouds | void
  background: "veins",
  fx: { scan: true, grain: true, embers: true, tilt: true, trail: true, click: true },
  // Each background keeps its own slider values, set from the settings panel,
  // e.g. { veins: { speed: 1.4, thick: 2 } }. Empty = defaults.
  bgs: {},
  // A picture shown behind the effect: dark parts of the background turn see-through.
  bgImage: { on: false, src: "", dim: 0.6, blur: 0, cover: 2 },
  // Strength of the overlays and card effects. 1 = normal, 0 = none.
  amt: { scan: 1, grain: 1, embers: 1, tilt: 1, glow: 1 },

  // The look of the card. Every option is listed in settings → Style.
  style: { card: "glass", corners: true, avatar: "circle", ring: "spin", name: "glow", links: "slide", socials: "square",
    nameFont: "Space Grotesk", bodyFont: "JetBrains Mono", enter: "blur", border: "spin", glitch: "#00e5ff", rCard: 4, rBtn: 2, rAv: 50, cursor: "cross" },

  // Which cards are visible.
  show: {
    uid: true, clock: true, avatar: true, handle: true, bio: true, enter: true,
    socials: true, links: true, player: true, views: true, presence: true, boot: true,
  },

  socials: [], // { icon: "simple-icons:discord", label: "discord", url: "https://discord.gg/invite" }
  links: [], // { title: "YouTube", subtitle: "my channel", url: "https://youtube.com/@you", icon: "simple-icons:youtube" }

  discordId: "", // live presence via Lanyard (join discord.gg/lanyard first)

  // track: phonk | ambient | synthwave | custom | soundcloud | off.
  // "custom" plays the song uploaded in settings; "soundcloud" plays the track link below in full.
  // lyrics: LRC lines like "[00:12.50] words", or plain lines. Shown beside the card.
  music: { track: "phonk", title: "", artist: "", src: "", soundcloud: "", lyrics: "", lyricOffset: 0 },

  boot: ["establishing connection", "bypassing firewall", "loading profile"],
  enterText: "click to enter",
};
