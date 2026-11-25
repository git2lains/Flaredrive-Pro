// src/App.tsx
import { ThemeProvider } from "@emotion/react";
import {
  createTheme,
  CssBaseline,
  GlobalStyles,
  Snackbar,
  Stack,
} from "@mui/material";
import React, { useCallback, useEffect, useState } from "react";

import Header from "./Header";
import Main from "./Main";
import ProgressDialog from "./ProgressDialog";
import { DriveSessionUser } from "./app/transfer";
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
  const [sessionUser, setSessionUser] = useState<DriveSessionUser | null>(null);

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

  if (isCenterPath(pathname)) {
    return (
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {globalStyles}
        <CenterApp onNavigateHome={() => navigateTo("/")} />
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {globalStyles}
      <TransferQueueProvider>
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
            onSessionUserChange={setSessionUser}
          />
        </Stack>
        <Snackbar
          autoHideDuration={5000}
          open={Boolean(error)}
          message={error?.message}
          onClose={() => setError(null)}
        />
        <ProgressDialog
          open={showProgressDialog}
          onClose={() => setShowProgressDialog(false)}
        />
      </TransferQueueProvider>
    </ThemeProvider>
  );
}

export default App;
