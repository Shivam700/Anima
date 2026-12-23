import { Tabs } from 'expo-router/tabs';

import { RouteTabBar } from '@/components/route-tab-bar';

export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <RouteTabBar {...props} />}
      screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="create" />
      <Tabs.Screen name="camera" />
      <Tabs.Screen name="storyboard" />
    </Tabs>
  );
}
