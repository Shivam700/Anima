import type { ArtworkSample } from './paintings/style';

// What the person has: the pictures they added.
export type Painting = { uri: string; sample: ArtworkSample; name?: string };
// `names`: what each prop is called, '' for one without a name yet.
export type Things = { props: string[]; names: string[]; paintings: Painting[] };

// A painting goes to the camera as it is: nothing is cut out of it.
export const wholePicture = (saved: string) => `${saved}#whole`;

export function labelOf(uri: string, { props, names, paintings }: Things) {
  const at = props.indexOf(uri);
  if (at >= 0) return names[at] || `prop ${at + 1}`;
  return paintings.find((painting) => painting.uri === uri)?.name || 'your painting';
}
