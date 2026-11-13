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
  background: "veins", // veins | nebula | warp | grid | rain | aurora | void
  fx: { scan: true, grain: true, embers: true, tilt: true },

  // Which cards are visible.
  show: {
    uid: true, clock: true, avatar: true, handle: true, bio: true, badges: true,
    socials: true, links: true, player: true, views: true, presence: true, boot: true,
  },

  badges: [], // { icon: "♛", label: "OG" }
  socials: [], // { icon: "discord", label: "Discord", url: "https://discord.gg/invite" }
  links: [], // { title: "YouTube", subtitle: "my channel", url: "https://youtube.com/@you", icon: "youtube" }

  discordId: "", // live presence via Lanyard (join discord.gg/lanyard first)

  // track: phonk | ambient | synthwave | custom | off.  "custom" plays the song uploaded in settings.
  music: { track: "phonk", title: "", artist: "", src: "" },

  boot: ["establishing connection", "bypassing firewall", "loading profile"],
  enterText: "click to enter",
};
