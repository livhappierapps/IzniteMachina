import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";

import { useColors } from "@/hooks/useColors";
import { goBack } from "@/utils/actions";

/**
 * Where Google and Apple sign-in return to. The sign-in screen underneath
 * finishes the flow, so this only gets out of its way. On Android the link also
 * opens as a route, which used to land on "not found".
 */
export default function SsoCallbackScreen() {
  const colors = useColors();

  useEffect(() => {
    goBack("/");
  }, []);

  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background }}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}
