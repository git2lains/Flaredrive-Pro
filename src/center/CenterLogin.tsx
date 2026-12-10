// src/center/CenterLogin.tsx
import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  InputAdornment,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  ArrowBack as ArrowBackIcon,
  Lock as LockIcon,
  Person as PersonIcon,
  TuneRounded as TuneRoundedIcon,
  Visibility,
  VisibilityOff,
} from "@mui/icons-material";
import { loginCenter, PublicUserInfo } from "./api";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: "dark" | "light" | "auto";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

interface CenterLoginProps {
  turnstileEnabled: boolean;
  turnstileSiteKey: string | null;
  onLoginSuccess: (user: PublicUserInfo) => void;
  onNavigateHome: () => void;
}

export default function CenterLogin({
  turnstileEnabled,
  turnstileSiteKey,
  onLoginSuccess,
  onNavigateHome,
}: CenterLoginProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!turnstileEnabled || !turnstileSiteKey) return;

    let cancelled = false;

    const mountWidget = () => {
      if (
        cancelled ||
        !window.turnstile ||
        !turnstileContainerRef.current ||
        widgetIdRef.current !== null
      ) {
        return;
      }
      turnstileContainerRef.current.innerHTML = "";
      widgetIdRef.current = window.turnstile.render(
        turnstileContainerRef.current,
        {
          sitekey: turnstileSiteKey,
          theme: "dark",
          callback: (token: string) => setTurnstileToken(token),
          "expired-callback": () => setTurnstileToken(""),
          "error-callback": () => setTurnstileToken(""),
        }
      );
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[data-cf-turnstile="1"]'
      );
      if (existingScript) {
        existingScript.addEventListener("load", mountWidget);
      } else {
        const script = document.createElement("script");
        script.src =
          "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.setAttribute("data-cf-turnstile", "1");
        script.onload = mountWidget;
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore cleanup errors
        }
        widgetIdRef.current = null;
      }
    };
  }, [turnstileEnabled, turnstileSiteKey]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!username.trim() || !password) {
      setError("请输入管理员用户名和密码");
      return;
    }
    if (turnstileEnabled && !turnstileToken) {
      setError("请先完成人机验证");
      return;
    }

    setSubmitting(true);
    try {
      const { user } = await loginCenter({
        username: username.trim(),
        password,
        turnstileToken: turnstileEnabled ? turnstileToken : undefined,
      });
      onLoginSuccess(user);
    } catch (err: any) {
      setError(err?.message || "登录失败");
      if (turnstileEnabled && widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.reset(widgetIdRef.current);
          setTurnstileToken("");
        } catch {
          // ignore
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Box
      sx={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        px: 2,
        py: 4,
      }}
    >
      <Paper
        elevation={12}
        sx={{
          width: "100%",
          maxWidth: 420,
          borderRadius: 4,
          overflow: "hidden",
          backgroundColor: "rgba(18, 20, 34, 0.88)",
          backdropFilter: "blur(24px)",
          WebkitBackdropFilter: "blur(24px)",
          border: "1px solid rgba(140, 130, 255, 0.16)",
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.6)",
        }}
      >
        {/* Top gradient header */}
        <Box
          sx={{
            pt: 4.5,
            pb: 3.5,
            px: 3,
            textAlign: "center",
            background:
              "radial-gradient(circle at 50% 0%, rgba(114, 102, 255, 0.28) 0%, rgba(30, 28, 62, 0.45) 65%, rgba(18, 20, 34, 0) 100%)",
            borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
          }}
        >
          <Box
            sx={{
              width: 52,
              height: 52,
              mx: "auto",
              mb: 2,
              borderRadius: 3,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "rgba(115, 103, 240, 0.18)",
              border: "1px solid rgba(138, 128, 255, 0.35)",
              boxShadow: "0 0 24px rgba(115, 103, 240, 0.3)",
            }}
          >
            <TuneRoundedIcon sx={{ color: "#9c92ff", fontSize: 28 }} />
          </Box>
          <Typography
            variant="h5"
            sx={{ fontWeight: 800, letterSpacing: 0.3, color: "#fff" }}
          >
            FlareDrive-Pro
          </Typography>
          <Typography
            variant="body2"
            sx={{ mt: 0.5, color: "rgba(255, 255, 255, 0.55)" }}
          >
            控制中心
          </Typography>
        </Box>

        {/* Form */}
        <Box component="form" onSubmit={handleSubmit} sx={{ p: 3.5 }}>
          <Stack spacing={2.5}>
            {error && (
              <Alert severity="error" sx={{ borderRadius: 2 }}>
                {error}
              </Alert>
            )}

            <TextField
              label="用户名"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              fullWidth
              autoComplete="username"
              autoFocus
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <PersonIcon
                      sx={{ color: "rgba(255,255,255,0.5)", fontSize: 20 }}
                    />
                  </InputAdornment>
                ),
              }}
            />

            <TextField
              label="密码"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              fullWidth
              autoComplete="current-password"
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <LockIcon
                      sx={{ color: "rgba(255,255,255,0.5)", fontSize: 20 }}
                    />
                  </InputAdornment>
                ),
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      edge="end"
                      size="small"
                      onClick={() => setShowPassword((prev) => !prev)}
                      tabIndex={-1}
                    >
                      {showPassword ? (
                        <VisibilityOff fontSize="small" />
                      ) : (
                        <Visibility fontSize="small" />
                      )}
                    </IconButton>
                  </InputAdornment>
                ),
              }}
            />

            {turnstileEnabled && turnstileSiteKey && (
              <Box
                sx={{
                  display: "flex",
                  justifyContent: "center",
                  minHeight: 65,
                }}
              >
                <div ref={turnstileContainerRef} />
              </Box>
            )}

            <Button
              type="submit"
              variant="contained"
              fullWidth
              disabled={submitting}
              sx={{
                height: 46,
                borderRadius: 2,
                fontWeight: 700,
                fontSize: "0.96rem",
                letterSpacing: 2,
                background: "linear-gradient(90deg, #6d61f2 0%, #8668ff 100%)",
                boxShadow: "0 8px 24px rgba(114, 102, 255, 0.38)",
                "&:hover": {
                  background:
                    "linear-gradient(90deg, #5e52e6 0%, #7859fa 100%)",
                },
              }}
            >
              {submitting ? (
                <CircularProgress size={22} sx={{ color: "#fff" }} />
              ) : (
                "登 录"
              )}
            </Button>

            <Box sx={{ textAlign: "center", pt: 0.5 }}>
              <Button
                size="small"
                startIcon={<ArrowBackIcon sx={{ fontSize: 16 }} />}
                onClick={onNavigateHome}
                sx={{
                  color: "rgba(255, 255, 255, 0.55)",
                  textTransform: "none",
                  fontSize: "0.82rem",
                  "&:hover": {
                    color: "#fff",
                    backgroundColor: "transparent",
                  },
                }}
              >
                返回网盘
              </Button>
            </Box>

            <Box sx={{ textAlign: "center", pt: 0.25 }}>
              <Typography
                variant="caption"
                sx={{ color: "rgba(255, 255, 255, 0.42)", letterSpacing: 0.3 }}
              >
                by{" "}
                <Box
                  component="a"
                  href="https://git2lains.github.io/personal-site"
                  target="_blank"
                  rel="noopener noreferrer"
                  sx={{
                    color: "rgba(156, 146, 255, 0.9)",
                    textDecoration: "none",
                    fontWeight: 600,
                    transition: "color 0.2s ease",
                    "&:hover": {
                      color: "#b8b0ff",
                      textDecoration: "underline",
                    },
                  }}
                >
                  lains
                </Box>
              </Typography>
            </Box>
          </Stack>
        </Box>
      </Paper>
    </Box>
  );
}
