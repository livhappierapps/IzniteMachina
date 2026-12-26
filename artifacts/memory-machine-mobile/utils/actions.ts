import { router, type Href } from "expo-router";
import { Alert, Linking } from "react-native";

/** Open a web link, telling the user when the phone can't. */
export function openLink(url: string): void {
  Linking.openURL(url).catch(() => {
    Alert.alert("Couldn't open the link", `Try opening it in your browser:\n${url}`);
  });
}

/** Go back, or to a fallback screen when there is nothing to go back to. */
export function goBack(fallback: Href): void {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}
