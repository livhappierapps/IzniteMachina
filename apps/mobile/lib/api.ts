import { useAuth } from "@clerk/clerk-expo";
import { createClient, type Client } from "@iznite-machina/api-client";
import { useMemo } from "react";
import { config } from "./config";

export function useApi(): Client {
  const { getToken } = useAuth();
  return useMemo(() => createClient({ baseUrl: config.apiUrl, getToken: () => getToken() }), [getToken]);
}
