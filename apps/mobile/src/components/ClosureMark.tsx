import { Image } from "expo-image";
import { CLOSURE_ICON } from "./brandAssets";

export function ClosureMark({ size }: { readonly size: number }) {
  return (
    <Image
      source={CLOSURE_ICON}
      accessibilityIgnoresInvertColors
      style={{ width: size, height: size }}
    />
  );
}
