// src/App.tsx
import { ThemeProvider } from "@emotion/react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  createTheme,
  CssBaseline,
  GlobalStyles,
  Paper,
  Snackbar,
  Stack,
} from "@mui/material";
import React, { useCallback, useEffect, useState } from "react";

import DriveLogin from "./DriveLogin";
import Header from "./Header";
import Main from "./Main";
import ProgressDialog from "./ProgressDialog";
import {
  DriveAuthSessionResponse,
  fetchDriveSession,
  logoutDrive,
  onDriveUnauthorized,
} from "./app/auth";
import { clearLatestDriveUser, DriveSessionUser } from "./app/transfer";
import { TransferQueueProvider } from "./app/transferQueue";
import CenterApp from "./center/CenterApp";

const globalStyles = (
  <GlobalStyles
    styles={{
      "html, body, #root": {
        height: "100%",
        backgroundImage: "url(/bg-dark.webp)",
        backgroundSize: "cover",
        backgroundPosition: "center",
        backgroundRepeat: "no-repeat",
        backgroundAttachment: "fixed",
      },
    }}
  />
);

const theme = createTheme({
  palette: {
    mode: "dark",
    primary: { main: "#6b7cff" },
    background: {
      default: "rgba(13, 15, 26, 0)",
      paper: "rgba(23, 24, 36, 0.5)",
    },
  },
  components: {
    MuiPaper: {
      styleOverrides: {
        root: {
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          boxShadow: "0 8px 32px 0 rgba(0, 0, 0, 0.37)",
          backgroundImage: "none",
        },
      },
    },
    MuiSnackbarContent: {
      styleOverrides: {
        root: {
          backgroundColor: "rgba(24, 26, 44, 0.95)",
          color: "#ffffff",
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
          border: "1px solid rgba(255, 255, 255, 0.12)",
          borderRadius: 10,
        },
      },
    },
  },
});

export type SortField = "name" | "time" | "size" | "type";
export type SortOrder = "asc" | "desc";
export type ViewMode = "list" | "grid";

function isCenterPath(pathname: string): boolean {
  return pathname === "/center" || pathname.startsWith("/center/");
}

function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [search, setSearch] = useState("");
  const [showProgressDialog, setShowProgressDialog] = React.useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [sessionUser, setSessionUser] = useState<DriveSessionUser | null>(null);

  const [authLoading, setAuthLoading] = useState(() => !isCenterPath(window.location.pathname));
  const [authConfig, setAuthConfig] = useState<DriveAuthSessionResponse | null>(null);
  const [authInitError, setAuthInitError] = useState<string | null>(null);
  const [showLoginView, setShowLoginView] = useState(false);

  const [sortField, setSortField] = useState<SortField>("name");
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");

  useEffect(() => {
    const handlePopState = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const navigateTo = useCallback((targetPath: string) => {
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, "", targetPath);
      setPathname(targetPath);
    }
  }, []);

  const loadDriveSession = useCallback(async () => {
    setAuthLoading(true);
    setAuthInitError(null);
    try {
      const res = await fetchDriveSession();
      setAuthConfig(res);
      if (res.authenticated && res.user) {
        setSessionUser(res.user);
      } else {
        clearLatestDriveUser();
        setSessionUser(null);
      }
    } catch (err: any) {
      setAuthInitError(err?.message || "无法连接网盘认证服务");
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isCenterPath(pathname)) {
      void loadDriveSession();
    }
  }, [pathname, loadDriveSession]);

  useEffect(() => {
    return onDriveUnauthorized(() => {
      clearLatestDriveUser();
      setSessionUser(null);
      setAuthConfig((prev) =>
        prev ? { ...prev, authenticated: false, user: null } : prev
      );
      setToastMessage("登录状态已过期，请重新登录");
    });
  }, []);

  const handleDriveLogout = useCallback(async () => {
    await logoutDrive();
    clearLatestDriveUser();
    setSessionUser(null);
    setSearch("");
    setShowProgressDialog(false);
    setShowLoginView(false);
    setAuthConfig((prev) =>
      prev ? { ...prev, authenticated: false, user: null } : prev
    );
    setToastMessage("已安全退出登录");
  }, []);

  if (isCenterPath(pathname)) {
    return (
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {globalStyles}
        <CenterApp onNavigateHome={() => navigateTo("/")} />
      </ThemeProvider>
    );
  }

  const mustLogin = Boolean(authConfig?.authRequired && !sessionUser);
  const shouldRenderLogin = mustLogin || showLoginView;

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {globalStyles}
      {authLoading ? (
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
      ) : authInitError && !authConfig ? (
        <Box
          sx={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            px: 2,
          }}
        >
          <Paper sx={{ p: 3, maxWidth: 460, width: "100%", borderRadius: 3 }}>
            <Stack spacing={2}>
              <Alert severity="error">{authInitError}</Alert>
              <Button variant="contained" onClick={() => void loadDriveSession()}>
                重试
              </Button>
            </Stack>
          </Paper>
        </Box>
      ) : shouldRenderLogin ? (
        <DriveLogin
          turnstileEnabled={Boolean(authConfig?.turnstileEnabled)}
          turnstileSiteKey={authConfig?.turnstileSiteKey || null}
          publicRead={Boolean(authConfig?.publicRead)}
          onLoginSuccess={(user) => {
            setSessionUser(user);
            setShowLoginView(false);
            setAuthConfig((prev) =>
              prev ? { ...prev, authenticated: true, user } : prev
            );
            setToastMessage(`欢迎回来，${user.username}`);
          }}
          onOpenCenter={() => navigateTo("/center")}
          onCancelLogin={
            authConfig?.publicRead ? () => setShowLoginView(false) : undefined
          }
        />
      ) : (
        <TransferQueueProvider key={sessionUser?.username || "guest"}>
          <Stack sx={{ height: "100%" }}>
            <Header
              search={search}
              onSearchChange={(newSearch: string) => setSearch(newSearch)}
              setShowProgressDialog={setShowProgressDialog}
              sortField={sortField}
              sortOrder={sortOrder}
              onSortChange={(field, order) => {
                setSortField(field);
                setSortOrder(order);
              }}
              viewMode={viewMode}
              onViewChange={setViewMode}
              sessionUser={sessionUser}
              publicRead={Boolean(authConfig?.publicRead)}
              loginAvailable={Boolean(authConfig?.loginAvailable)}
              onRequestLogin={() => setShowLoginView(true)}
              onLogout={handleDriveLogout}
              onOpenCenter={() => navigateTo("/center")}
            />
            <Main
              search={search}
              onError={setError}
              sortField={sortField}
              sortOrder={sortOrder}
              viewMode={viewMode}
              setShowProgressDialog={setShowProgressDialog}
              sessionUser={sessionUser}
              publicRead={Boolean(authConfig?.publicRead)}
              onSessionUserChange={setSessionUser}
            />
          </Stack>
          <ProgressDialog
            open={showProgressDialog}
            onClose={() => setShowProgressDialog(false)}
          />
        </TransferQueueProvider>
      )}
      <Snackbar
        autoHideDuration={5000}
        open={Boolean(error)}
        message={error?.message}
        onClose={() => setError(null)}
      />
      <Snackbar
        autoHideDuration={4000}
        open={Boolean(toastMessage)}
        message={toastMessage}
        onClose={() => setToastMessage(null)}
      />
    </ThemeProvider>
  );
}

export default App;
