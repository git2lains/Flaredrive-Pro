// src/center/CenterApp.tsx
import React, { useEffect, useState } from "react";
import { Alert, Box, CircularProgress, Snackbar } from "@mui/material";
import {
  CenterConfigResponse,
  fetchCenterConfig,
  PublicUserInfo,
} from "./api";
import CenterLogin from "./CenterLogin";
import CenterDashboard from "./CenterDashboard";

interface CenterAppProps {
  onNavigateHome: () => void;
}

export default function CenterApp({ onNavigateHome }: CenterAppProps) {
  const [config, setConfig] = useState<CenterConfigResponse | null>(null);
  const [currentAdmin, setCurrentAdmin] = useState<PublicUserInfo | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = "FlareDrive-Pro · 控制中心";
    return () => {
      document.title = prevTitle;
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    fetchCenterConfig()
      .then((res) => {
        if (!mounted) return;
        setConfig(res);
        if (res.authenticated && res.currentUser) {
          setCurrentAdmin(res.currentUser);
        }
      })
      .catch((err: any) => {
        if (!mounted) return;
        const msg = err?.message || "无法连接控制中心后端服务";
        setInitError(msg);
        setToast(msg);
        setConfig({
          turnstileEnabled: false,
          turnstileSiteKey: null,
          authenticated: false,
          currentUser: null,
        });
      })
      .finally(() => {
        if (mounted) setInitializing(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  return (
    <>
      {initError && !currentAdmin && (
        <Box sx={{ maxWidth: 680, mx: "auto", pt: 3, px: 2 }}>
          <Alert severity="warning" sx={{ borderRadius: 2 }}>
            {initError}
          </Alert>
        </Box>
      )}
      {initializing ? (
        <Box
          sx={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <CircularProgress />
        </Box>
      ) : currentAdmin ? (
        <CenterDashboard
          currentAdmin={currentAdmin}
          onLogout={() => {
            setCurrentAdmin(null);
            setToast("已安全退出控制中心");
          }}
          onNavigateHome={onNavigateHome}
          onNotify={(msg) => setToast(msg)}
        />
      ) : (
        <CenterLogin
          turnstileEnabled={Boolean(config?.turnstileEnabled)}
          turnstileSiteKey={config?.turnstileSiteKey || null}
          onLoginSuccess={(user) => {
            setCurrentAdmin(user);
            setToast(`欢迎回来，${user.username}`);
          }}
          onNavigateHome={onNavigateHome}
        />
      )}

      <Snackbar
        open={Boolean(toast)}
        autoHideDuration={4000}
        onClose={() => setToast(null)}
        message={toast}
      />
    </>
  );
}
