// src/center/ResetPasswordDialog.tsx
import React, { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  AutoFixHigh as AutoFixHighIcon,
  ContentCopy as ContentCopyIcon,
  Visibility,
  VisibilityOff,
} from "@mui/icons-material";
import { PublicUserInfo } from "./api";

interface ResetPasswordDialogProps {
  open: boolean;
  user: PublicUserInfo | null;
  onClose: () => void;
  onResetPassword: (username: string, newPassword: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

function generateStrongPassword(length = 16): string {
  const chars =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";
  const randomValues = new Uint32Array(length);
  crypto.getRandomValues(randomValues);
  return Array.from(randomValues)
    .map((v) => chars[v % chars.length])
    .join("");
}

export default function ResetPasswordDialog({
  open,
  user,
  onClose,
  onResetPassword,
  onNotify,
}: ResetPasswordDialogProps) {
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNewPassword("");
      setShowPassword(true);
      setError(null);
    }
  }, [open, user]);

  if (!user) return null;

  const webdavUrl = `${window.location.origin}/webdav`;

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`已复制${label}`);
    } catch {
      onNotify("复制失败，请手动复制");
    }
  };

  const handleSave = async () => {
    setError(null);
    if (!newPassword || newPassword.length < 4) {
      setError("新密码长度至少为 4 位");
      return;
    }
    setSaving(true);
    try {
      await onResetPassword(user.username, newPassword);
      onClose();
    } catch (err: any) {
      setError(err?.message || "重置密码失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={saving ? undefined : onClose}
      fullWidth
      maxWidth="xs"
      PaperProps={{
        sx: {
          borderRadius: 3,
          backgroundColor: "#141625",
          backgroundImage: "none",
          border: "1px solid rgba(255, 255, 255, 0.1)",
        },
      }}
    >
      <DialogTitle
        sx={{
          fontWeight: 700,
          borderBottom: "1px solid rgba(255, 255, 255, 0.07)",
        }}
      >
        凭证管理与重置密码: {user.username}
      </DialogTitle>

      <DialogContent sx={{ py: 2.5 }}>
        <Stack spacing={2.2} sx={{ mt: 0.5 }}>
          {error && (
            <Alert severity="error" sx={{ borderRadius: 2 }}>
              {error}
            </Alert>
          )}

          <Box
            sx={{
              p: 1.5,
              borderRadius: 2,
              backgroundColor: "rgba(255,255,255,0.03)",
              border: "1px solid rgba(255,255,255,0.07)",
            }}
          >
            <Typography
              variant="caption"
              sx={{ color: "rgba(255,255,255,0.5)", display: "block" }}
            >
              WebDAV 挂载接口地址
            </Typography>
            <Stack
              direction="row"
              alignItems="center"
              justifyContent="space-between"
              sx={{ mt: 0.3 }}
            >
              <Typography
                variant="body2"
                sx={{ fontFamily: "monospace", wordBreak: "break-all" }}
              >
                {webdavUrl}
              </Typography>
              <Tooltip title="复制 WebDAV 地址">
                <IconButton
                  size="small"
                  onClick={() => handleCopy(webdavUrl, " WebDAV 地址")}
                >
                  <ContentCopyIcon fontSize="inherit" />
                </IconButton>
              </Tooltip>
            </Stack>
          </Box>

          <Box>
            <Stack
              direction="row"
              justifyContent="space-between"
              alignItems="center"
              sx={{ mb: 0.8 }}
            >
              <Typography
                variant="body2"
                sx={{ color: "rgba(255,255,255,0.7)" }}
              >
                设置新密码
              </Typography>
              <Button
                size="small"
                startIcon={<AutoFixHighIcon fontSize="small" />}
                onClick={() => {
                  const pwd = generateStrongPassword(16);
                  setNewPassword(pwd);
                  setShowPassword(true);
                }}
                sx={{ textTransform: "none", color: "#9c92ff" }}
              >
                随机生成强密码
              </Button>
            </Stack>

            <TextField
              fullWidth
              placeholder="输入新密码 (至少 4 位)"
              type={showPassword ? "text" : "password"}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    {newPassword && (
                      <Tooltip title="复制新密码">
                        <IconButton
                          size="small"
                          onClick={() => handleCopy(newPassword, "新密码")}
                        >
                          <ContentCopyIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    <IconButton
                      size="small"
                      edge="end"
                      onClick={() => setShowPassword((p) => !p)}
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
          </Box>
        </Stack>
      </DialogContent>

      <DialogActions
        sx={{
          px: 3,
          py: 1.8,
          borderTop: "1px solid rgba(255, 255, 255, 0.07)",
        }}
      >
        <Button onClick={onClose} disabled={saving}>
          关闭
        </Button>
        <Button
          variant="contained"
          disabled={saving || !newPassword}
          onClick={handleSave}
          sx={{
            borderRadius: 2,
            fontWeight: 700,
            background: "linear-gradient(90deg, #6d61f2 0%, #8367ff 100%)",
          }}
        >
          {saving ? "保存中..." : "更新密码"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
