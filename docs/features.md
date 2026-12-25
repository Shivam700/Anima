# The features: what "done" means

A feature is done when every line of its list is true **in a recording made on the owner's iPhone**. Until then it is
not done, however good the test clips look. The numbers are first targets, set on 2026-12-23: change one only with a
reason written here.

## Done for every feature

- [ ] At least 30 frames a second on the owner's iPhone 17 Pro, with the phone sideways and one other feature on.
- [ ] The recording matches the live picture: same things, same places, no buttons in it.
- [ ] It works at arm's length, upright and sideways, sitting and walking.
- [ ] When the camera loses the hand, face or body, the thing fades or waits. It never jumps to a wrong place.
- [ ] Turning it off leaves every other feature working. Its switch is one line.
- [ ] It comes on only when asked for, and what is instant shows within half a second of the words being understood.

**How each is tested:** its rules with `npm test`; its picture on the same recorded clips through the real Swift on a
Mac, compared with the last good version; then the owner's recording. Section 7 of
[architecture.md](architecture.md) has the steps.

**Prove first** is a small experiment, thrown away afterwards, that answers the riskiest question before the feature is
built. If it fails, the plan changes, not the list.

## Props

**Now:** 3D and drawn props work on test clips. Not confirmed on the owner's phone.

- [ ] Stays in the grip, on the asked-for side, in every frame where the hand is seen, also while the hand turns.
- [ ] Fingers are in front of it, and it looks solid, not like paper.
- [ ] A new thing appears within 10 seconds of being asked for, and at once the next time.

**Prove first:** speed of finding the hand on the phone, with the avatar on.

## Avatar

**Now:** head and body exist. Whatever still shows of the person is painted out, also a hand away from the body, and the
head stays on when the face is turned away or covered. Known faults: a very fast hand can show for a frame or two, and a
mug near the head looks too big. On the owner's iPhone it ran at 60 frames a second, but the phone got warm: within a
minute the body was found 10 times a second instead of 60, and trailed behind. Now it is found 30 times a second from
the start, with a lighter model once the phone is warm. Not yet tried there.

- [ ] No skin, hair or sleeve of the person shows, in any frame. The worst frame counts, not the average.
- [ ] Edges are steady: no flicker or shimmer when the person holds still.
- [ ] Mouth, eyes, head and arms move with the person, with no delay they notice.
- [ ] At least 30 frames a second with the whole body on.
- [ ] The recording matches the live picture.

**Prove first:** frames per second with the whole body on the phone. Finding the body alone takes about as long as one
frame at 30 a second (33 to 36 ms with MediaPipe's heavy model on an iPhone 17 Pro), so it has to run beside the
drawing, never before it.

## Wear my painting

**Now:** the mask exists. No bag.

- [ ] The painting is recognizable, not mirrored, and its colors are not changed.
- [ ] The mask covers the face, with its eyes and mouth on the person's.
- [ ] The bag hangs from the hand or shoulder and swings, with the strap behind the fingers.

**How:** one bag modelled in Blender, like the mug, with the painting printed on it on the phone. It is exactly their
painting, at once, free, and needs no server. **Prove first:** how the strap sits on a real shoulder.

## My painting behind me

**Now:** on the owner's iPhone, not yet seen working there: the first try had no painting in the app. Asked for without one,
the photos open to pick one. "Put my painting behind me", or the painting marked "Behind you" in
the camera's drawer. It is instant, free, on the phone and works on both cameras.

- [ ] The painting is recognizable, not mirrored, upright however the phone is held, and its colors are not changed.
- [ ] No rim of the real background round hair, hands and shoulders, and no flicker at the edge while holding still.
- [ ] A moving hand keeps its shape: the painting is never seen through it, nor the real background beside it.
- [ ] Props, fire and characters are in front of the painting.

**Known limits:** real things in the hand (a cup, a bag) may be painted over, since only people are cut out. Everyone
in the picture stays, strangers too. With an avatar's whole body on it is the other way round: the painting has no hole,
so nothing real shows, neither hands nor strangers, and the phone has less to do. **Prove first:** frames per second on the phone, alone and with a prop in the hand.

## Sky

**Now:** not started.

- [ ] No painting on buildings, trees, hair or hands, and no flicker at the edges.
- [ ] The painted sky stays still while the phone turns.
- [ ] With no sky in view, nothing happens and the screen says why.

**Prove first:** which model finds the sky on street clips, on a computer. Apple has no live sky finder that we found.

| Option | For | Against |
|---|---|---|
| [skyseg for Core ML](https://huggingface.co/melmass/skyseg-coreml) | MIT license. 16.5 ms a picture on an M1 Pro, by its page | No iPhone time given; made for macOS 15 |
| [fotometis-sky](https://huggingface.co/twistlabs/fotometis-sky) | MIT license, 2.5 MB | Its author says it can take building detail for sky |
| [Google's Scene Semantics](https://developers.google.com/ar/develop/scene-semantics) | Sky is among its best labels | Quality not promised with the phone sideways; the front camera isn't mentioned |

To keep it still, ARKit can report
[the phone's movement during face tracking](https://developer.apple.com/documentation/arkit/arfacetrackingconfiguration/isworldtrackingenabled),
which the app doesn't use yet.

## Dreamy

**Now:** not started. The easiest of the new ones: Apple's
[person cut-out](https://developer.apple.com/documentation/vision/vngeneratepersonsegmentationrequest) is already in the app.

- [ ] Hair, hands and held props stay sharp, with no halo round them.
- [ ] The edge doesn't shimmer while the person holds still.

**Prove first:** the edge of the hair, and other people on the street, who would stay sharp too.

## Lights

**Now:** not started. The hardest: RealityKit's lights fall on 3D things, not on the real person, so the picture itself
has to be shaded with ARKit's face shape and the
[front camera's depth](https://developer.apple.com/documentation/arkit/arframe/captureddepthdata).

- [ ] The light stays on the person, follows the face and leaves the background alone.
- [ ] It falls on the avatar and the props too.

**Prove first:** a soft colored glow on the face, on recorded clips. The depth doesn't come with every frame.

## After filming

**Now:** `/api/make-real` sends a clip to a video model and can change only some seconds of it, keeping the original
sound. Only the two older camera screens use it. It took 44 s for a 10 s clip.

- [ ] The person's face, the words they say and the rest of the picture are the same as before.
- [ ] Back within about a minute for a 10-second clip, in the background.
- [ ] The original is always kept, and the price is agreed to each time.

**Prove first:** does a real face stay the same? Compare models from several makers on the same stock clip.

"Keep everything else the same" is a request to a model, not a guarantee. FLUX takes clips under 15 s. Cutting and
joining uses the Mac's ffmpeg today, so a hosted server needs its own.
