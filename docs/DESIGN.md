# Design

**Yggdrasil. Connecting to the worlds.** In the myth the world tree holds the worlds together. Here it does the same job: what you have open hangs in its branches, what you return to is at its roots, and each world has its own tree.

## What the evidence says, and what we did about it

| Finding | Decision |
|---|---|
| People judge a page within about 50 ms, and prefer ones that are simple and look like what they expect ([Tuch et al., Google](https://research.google/pubs/the-role-of-visual-complexity-and-prototypicality-regarding-first-impression-of-websites-working-towards-understanding-aesthetic-judgments/)). Complexity hurts more than colour helps ([Reinecke et al.](https://kgajos.seas.harvard.edu/papers/reinecke13aesthetics.pdf)). | Home has one focal point. The tree, trunk and roots all lead to the command field. The address stays at the top, where every browser has it. |
| Tabs serve as reminders and people fear losing them, yet a flat strip doesn't show how the pages relate ([Carnegie Mellon, CHI 2021](https://www.cmu.edu/news/stories/archives/2021/may/overcoming-tab-overload.html)). | A page opened from another hangs beneath it. Branches fold, and never hide the tab in use. |
| Arc's makers said it cost too much to learn for what it gave most people ([their letter](https://browsercompany.substack.com/p/letter-to-arc-members-2025)). | Nothing here has to be learned. Tabs branch by themselves, and the switcher for worlds appears only once there are two. |
| Safari 15 and Firefox drew complaints that the active tab was hard to find ([Safari](https://www.macrumors.com/2021/10/04/safari-15-tab-design-complaints), [Firefox](https://bugzilla.mozilla.org/show_bug.cgi?id=1718805)). | The active tab is a raised card with bolder text, in both themes. |
| Testers of Firefox's 2026 redesign objected to wasted space, over-round corners and strong colour ([Mozilla Connect](https://connect.mozilla.org/t5/discussions/take-project-nova-for-a-spin-in-nightly/m-p/132954)). | We kept the deep coloured frame, because it sets the page apart and gives Yggdrasil its character, and made it easy to leave: the light frame is one click in Settings. Density, corners, colour, tint and interface size are all adjustable. |

These are studies of websites, reports and forum threads, not tests of this browser. We found no solid evidence for an ideal animation length; the short ones here are a judgement. Watching five people use it would teach us more than any of the above.

## Rules

- **One hue.** Every colour derives from `--hue` and `--tint` in `src/ui/style.css`. A world changes the hue and nothing else.
- **Deep frame, light page.** The sidebar and toolbar are dark so the page is the brightest thing in the window.
- **Colour means something.** It marks the active thing, the tree, or a warning. Amber is the one colour outside the hue, and only means something is waiting for you.
- **Sizes.** Text is 14 px, rows and buttons 36 to 40 px, the toolbar 60 px. Nothing to click is under 24 px, the least WCAG 2.2 allows.
- **Home earns its space.** What needs you today is said under the greeting, and nothing is said when nothing does. Updates and tasks come first, above the fold.
- **Still when idle.** The tree is drawn once and grows in once per launch. The sky changes with the clock, once a minute at most. Reduced motion skips the growth.
- **The page comes first.** Only things you open float over a page. Notices go in the address line.
- **One typeface,** Schibsted Grotesk, drawn for a Norwegian news group and made for small sizes on screens.
- **The mark** is one globe parted into the nine worlds by the tree, which is only the space between them. Five branches and four roots reach the rim. One stem leads and the limbs leave it at different heights, so keep it uneven: a straight stroke with two arms is a rune that extremist groups use.

## The tree

`src/ui/tree.js` seeds a generator with the world's id, so a world always has the same tree. Points of light are scattered through a crown, and branches grow towards the nearest until all are reached. It is decoration for screen readers, since the sidebar has the same tabs.
