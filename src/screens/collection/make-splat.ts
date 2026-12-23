// Reads any image address (file, blob, or data URI) into a data URI the server can take.
async function asDataUri(uri: string): Promise<string> {
  if (uri.startsWith('data:image/')) return uri;
  const blob = await (await fetch(uri)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The drawing could not be read.'));
    reader.readAsDataURL(blob);
  });
}

// Sends a prop drawing to the server to be turned into a Gaussian splat (about a minute).
// Returns the splat as a data URI.
export async function makeSplat(imageUri: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch('/api/splat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: await asDataUri(imageUri) }),
    });
  } catch {
    throw new Error('Could not reach the 3D service. Check your connection and try again.');
  }
  const result = (await response.json().catch(() => ({}))) as { uri?: string; error?: string };
  if (!response.ok || !result.uri) throw new Error(result.error ?? 'The 3D prop could not be made.');
  return result.uri;
}
