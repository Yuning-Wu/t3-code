import { Image } from "expo-image";
import type { ReactNode } from "react";
import { View } from "react-native";

import { CLOSURE_ICON } from "../brandAssets";
import { ClosureMark } from "../ClosureMark";

export function preloadWelcomeArt() {
  return Image.loadAsync(CLOSURE_ICON);
}

export function WelcomeIntro({ children }: { readonly children: ReactNode }) {
  return (
    <View className="w-full max-w-[432px] items-center px-6">
      <ClosureMark size={112} />
      {children}
    </View>
  );
}
