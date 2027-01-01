import { use, useCallback, useState, type ComponentProps } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { ScrollComposeButton } from "../../components/ScrollComposeButton.android";
import {
  androidHomeFabPosition,
  type AndroidHomeFabLayout as SharedAndroidHomeFabLayout,
} from "./AndroidHomeFab.shared";
import { useWorkspaceState } from "../../state/workspace";
import { FabSuppressionContext, FabTopContext } from "./FabScrollContext";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import {
  WorkspaceTabsContext,
  useWorkspaceTabControls,
} from "../layout/workspace/WorkspaceTabsContext";
import {
  FLOATING_TABS,
  floatingTabsBarWidth,
  floatingTabsComposePosition,
  floatingTabsMetrics,
} from "../layout/workspace/floating-workspace-tabs";
import { useEnabledNavigationTabs } from "../layout/workspace/navigation-tabs";
import { useSoftKeyboardShowing } from "../keyboard/useSoftKeyboardShowing";
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";

export function AndroidHomeFabLayout(props: ComponentProps<typeof SharedAndroidHomeFabLayout>) {
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const insets = useSafeAreaInsets();
  const [layoutWidth, setLayoutWidth] = useState<number | null>(null);
  const { state } = useWorkspaceState();
  const { scale, fabSize } = useAndroidControlSizing();
  const enabledTabs = useEnabledNavigationTabs();
  const floatingWidth = props.paneWidth ?? layoutWidth;
  const barWidth =
    floatingWidth === null ? undefined : floatingTabsBarWidth(floatingWidth, insets.left);
  const size = floatingTabsEnabled
    ? floatingTabsMetrics(enabledTabs.length + 1, scale, fabSize, barWidth).height
    : fabSize;
  const workspace = useWorkspaceTabControls();
  const keyboardVisible = useSoftKeyboardShowing();

  const parentAcquireSuppression = use(FabSuppressionContext);
  const [suppressedCount, setSuppressedCount] = useState(0);
  const acquireSuppression = useCallback(() => {
    let released = false;
    setSuppressedCount((count) => count + 1);
    return () => {
      if (released) return;
      released = true;
      setSuppressedCount((count) => Math.max(0, count - 1));
    };
  }, []);
  const suppressionContext = props.disabled ? parentAcquireSuppression : acquireSuppression;

  const active = !props.disabled;
  const fabActive =
    active &&
    suppressedCount === 0 &&
    (!props.sidebar || floatingTabsEnabled) &&
    state.hasConnections;
  const showFab = fabActive && !keyboardVisible && floatingWidth !== null;
  const fabPosition = androidHomeFabPosition(insets.bottom, props.sidebar);
  const bottomClearance = floatingTabsEnabled
    ? insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + size
    : Math.max(workspace?.bottomClearance ?? 0, fabPosition.bottom + size + 16);
  const context =
    active && (floatingTabsEnabled || fabActive) && workspace
      ? { ...workspace, bottomClearance }
      : workspace;
  // Floating navigation already reports its row, FAB included, through bottomClearance.
  const fabTop = fabActive && !floatingTabsEnabled ? fabPosition.bottom + size : undefined;
  const contentInsets =
    active && props.reserveSafeAreaBottom
      ? floatingTabsEnabled
        ? { ...insets, bottom: bottomClearance }
        : fabActive
          ? { ...insets, bottom: Math.max(insets.bottom, fabPosition.bottom + size) }
          : insets
      : insets;

  // Floating navigation shares this row; Material split views put New thread in the rail.
  return (
    <View className="flex-1" onLayout={(event) => setLayoutWidth(event.nativeEvent.layout.width)}>
      <WorkspaceTabsContext value={context}>
        <FabTopContext value={fabTop}>
          <FabSuppressionContext value={suppressionContext}>
            <SafeAreaInsetsContext value={contentInsets}>{props.children}</SafeAreaInsetsContext>
          </FabSuppressionContext>
        </FabTopContext>
      </WorkspaceTabsContext>
      {showFab ? (
        <ScrollComposeButton
          size={size}
          expanded={false}
          onPress={props.onStartNewTask}
          className="absolute"
          style={
            floatingTabsEnabled
              ? floatingTabsComposePosition(insets.bottom, size, props.paneWidth)
              : fabPosition
          }
        />
      ) : null}
    </View>
  );
}
