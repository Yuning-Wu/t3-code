import { WRAPPED_START as START } from "@t3tools/client-runtime/state/wrapped";
import { View } from "react-native";
import Svg, { Defs, G, Image, LinearGradient, Mask, Rect, Stop } from "react-native-svg";

import { CLOSURE_ICON } from "../../components/brandAssets";
import { ClosureMark } from "../../components/ClosureMark";

/** Keep the original horizon and fade; reflect the same icon as the header. */
export function T3Reflection({ width }: { readonly width: number }) {
  const mark = Math.min(300, Math.round(width * 0.74));
  const height = Math.round(mark * 0.6);
  const depth = Math.round(height * 0.86);
  return (
    <View style={{ alignItems: "center", width: mark + 48 }}>
      <ClosureMark size={height} />
      <View
        style={{
          borderTopWidth: 3,
          borderTopColor: START.accent,
          experimental_backgroundImage: `linear-gradient(${START.water}, ${START.bg} 85%)`,
          alignItems: "center",
          width: "100%",
          height: depth,
          overflow: "hidden",
        }}
      >
        <Svg width={height} height={height}>
          <Defs>
            <LinearGradient id="depth" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#fff" stopOpacity="0.42" />
              <Stop offset="0.72" stopColor="#fff" stopOpacity="0" />
            </LinearGradient>
            <Mask id="fade">
              <Rect width={height} height={height} fill="url(#depth)" />
            </Mask>
          </Defs>
          <G mask="url(#fade)">
            <Image
              href={CLOSURE_ICON}
              width={height}
              height={height}
              transform={`translate(0, ${height}) scale(1, -1)`}
            />
          </G>
        </Svg>
      </View>
    </View>
  );
}
