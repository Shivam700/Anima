import { readAsStringAsync } from 'expo-file-system/legacy';
import { useEffect, useRef, useState, type ComponentType, type Ref } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView as RNWebView } from 'react-native-webview';

import { SplatStatus } from '@/components/splat-status';
import { SPLAT_VIEWER_HTML } from '@/props/splat-viewer-html';

type WebViewHandle = { postMessage: (message: string) => void };

// react-native-webview's published props resolve to never under React 19's types,
// so this declares just the props the viewer uses.
const WebView = RNWebView as unknown as ComponentType<{
  ref?: Ref<WebViewHandle>;
  source: { html: string; baseUrl: string };
  originWhitelist: string[];
  javaScriptEnabled: boolean;
  scrollEnabled: boolean;
  bounces: boolean;
  style: StyleProp<ViewStyle>;
  onMessage: (event: { nativeEvent: { data: string } }) => void;
}>;

// The bridge carries strings, so the splat goes over as base64 in pieces.
const CHUNK = 512 * 1024;

async function readBase64(uri: string) {
  const inline = uri.match(/^data:[^;]+;base64,(.*)$/);
  return inline ? inline[1] : readAsStringAsync(uri, { encoding: 'base64' });
}

// A Gaussian splat you can turn with a finger.
export function SplatView({
  uri,
  style,
  accessibilityLabel,
}: {
  uri: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel: string;
}) {
  const web = useRef<WebViewHandle>(null);
  const [ready, setReady] = useState(false);
  // What the viewer last reported, and for which splat; a new uri shows as loading.
  const [report, setReport] = useState<{ uri: string; state: string } | null>(null);
  const sending = useRef(uri);
  const setState = (next: string, about = sending.current) => setReport({ uri: about, state: next });
  const state = report?.uri === uri ? report.state : 'loading';

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    sending.current = uri;
    readBase64(uri)
      .then((data) => {
        if (cancelled || !web.current) return;
        web.current.postMessage(JSON.stringify({ type: 'begin' }));
        for (let i = 0; i < data.length; i += CHUNK) {
          web.current.postMessage(JSON.stringify({ type: 'chunk', data: data.slice(i, i + CHUNK) }));
        }
        web.current.postMessage(JSON.stringify({ type: 'end' }));
      })
      .catch(() => !cancelled && setState('The 3D prop could not be opened.', uri));
    return () => {
      cancelled = true;
    };
  }, [ready, uri]);

  return (
    <View style={style} accessible accessibilityLabel={accessibilityLabel} accessibilityHint="Drag to turn it">
      <WebView
        ref={web}
        source={{ html: SPLAT_VIEWER_HTML, baseUrl: 'https://localhost/' }}
        originWhitelist={['*']}
        javaScriptEnabled
        scrollEnabled={false}
        bounces={false}
        style={styles.web}
        onMessage={({ nativeEvent }) => {
          const message = JSON.parse(nativeEvent.data) as { type: string; message?: string };
          if (message.type === 'ready') setReady(true);
          else if (message.type === 'loaded') setState('shown');
          else if (message.type === 'error') setState(message.message ?? 'The 3D prop could not be shown.');
        }}
      />
      <SplatStatus state={state} />
    </View>
  );
}

const styles = StyleSheet.create({
  web: {
    flex: 1,
    backgroundColor: 'transparent',
  },
});
