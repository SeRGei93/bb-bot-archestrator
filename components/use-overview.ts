import { useCallback, useEffect, useState } from "react";
import { useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { OverviewResponse, rpcContract } from "@/contract";

export function useOverview() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(() => {
    rpc
      .call("overview", {})
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        setLoading(false);
      });
  }, [rpc]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useRealtime("bots-changed", refresh);

  return { rpc, data, error, loading, refresh };
}
