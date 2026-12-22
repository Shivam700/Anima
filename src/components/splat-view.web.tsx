import { useEffect, useRef, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { SplatStatus } from '@/components/splat-status';
import { SPLAT_VIEWER_HTML } from '@/props/splat-viewer-html';

// In the browser the same viewer runs in an iframe, and the splat goes over as one buffer.
export function SplatView({
  uri,
  style,
  accessibilityLabel,
}: {
  uri: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  // What the viewer last reported, and for which splat; a new uri shows as loading.
  const [report, setReport] = useState<{ uri: string; state: string } | null>(null);
  const sending = useRef(uri);
  const setState = (next: string, about = sending.current) => setReport({ uri: about, state: next });
  const state = report?.uri === uri ? report.state : 'loading';

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || typeof event.data !== 'string') return;
      const message = JSON.parse(event.data) as { type: string; message?: string };
      if (message.type === 'ready') setReady(true);
      else if (message.type === 'loaded') setState('shown');
      else if (message.type === 'error') setState(message.message ?? 'The 3D prop could not be shown.');
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, []);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    sending.current = uri;
    fetch(uri)
      .then((response) => response.arrayBuffer())
      .then((buffer) => {
        if (!cancelled) frame.current?.contentWindow?.postMessage({ type: 'buffer', buffer }, '*', [buffer]);
      })
      .catch(() => !cancelled && setState('The 3D prop could not be opened.', uri));
    return () => {
      cancelled = true;
    };
  }, [ready, uri]);

  return (
    <View style={style} accessible accessibilityLabel={accessibilityLabel} accessibilityHint="Drag to turn it">
      <iframe
        ref={frame}
        srcDoc={SPLAT_VIEWER_HTML}
        title={accessibilityLabel}
        sandbox="allow-scripts"
        style={{ border: 0, width: '100%', height: '100%', background: 'transparent' }}
      />
      <SplatStatus state={state} />
    </View>
  );
}
