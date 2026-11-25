// src/center/UserFormDialog.tsx
import React, { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  InputAdornment,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { Visibility, VisibilityOff } from "@mui/icons-material";
import {
  PublicUserInfo,
  QuotaUnit,
  UpsertUserPayload,
  UserPermission,
  UserRole,
} from "./api";

interface UserFormDialogProps {
  open: boolean;
  editingUser: PublicUserInfo | null;
  currentAdminUsername: string;
  onClose: () => void;
  onSubmit: (payload: UpsertUserPayload, isEdit: boolean) => Promise<void>;
}

function bytesToUnitValue(
  quotaBytes: number | null,
  unit: QuotaUnit
): string {
  if (quotaBytes === null || unit === "unlimited") return "";
  const divisor =
    unit === "GB" ? 1024 * 1024 * 1024 : 1024 * 1024;
  const val = Math.round((quotaBytes / divisor) * 100) / 100;
  return String(val);
}

export default function UserFormDialog({
  open,
  editingUser,
  currentAdminUsername,
  onClose,
  onSubmit,
}: UserFormDialogProps) {
  const isEdit = Boolean(editingUser);
  const isSelf = isEdit && editingUser?.username === currentAdminUsername;

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<UserRole>("user");
  const [permission, setPermission] = useState<UserPermission>("RW");
  const [rootPath, setRootPath] = useState("");
  const [quotaUnit, setQuotaUnit] = useState<QuotaUnit>("MB");
  const [quotaValue, setQuotaValue] = useState("1024");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPassword("");
    setShowPassword(false);

    if (editingUser) {
      setUsername(editingUser.username);
      setRole(editingUser.role);
      setPermission(editingUser.permission);
      setRootPath(editingUser.rootPath);
      const unit: QuotaUnit =
        editingUser.quotaBytes === null
          ? "unlimited"
          : editingUser.quotaUnit || "MB";
      setQuotaUnit(unit);
      setQuotaValue(
        unit === "unlimited"
          ? "0"
          : bytesToUnitValue(editingUser.quotaBytes, unit)
      );
    } else {
      setUsername("");
      setRole("user");
      setPermission("RW");
      setRootPath("");
      setQuotaUnit("MB");
      setQuotaValue("500");
    }
  }, [open, editingUser]);

  const presetButtonSx = {
    borderRadius: 1.5,
    px: 1.5,
    py: 0.5,
    fontSize: "0.78rem",
    textTransform: "none",
    color: "#8e85ff",
    borderColor: "rgba(115, 103, 240, 0.38)",
    backgroundColor: "rgba(115, 103, 240, 0.08)",
    "&:hover": {
      borderColor: "#8e85ff",
      backgroundColor: "rgba(115, 103, 240, 0.18)",
    },
  };

  const handleSave = async () => {
    setError(null);
    const cleanUser = username.trim();
    if (!cleanUser) {
      setError("请输入用户名");
      return;
    }
    if (!isEdit && (!password || password.length < 4)) {
      setError("请设置至少 4 位的登录密码");
      return;
    }
    if (isEdit && password && password.length < 4) {
      setError("新密码长度至少为 4 位");
      return;
    }

    let numericQuota: number | undefined = undefined;
    if (quotaUnit !== "unlimited") {
      numericQuota = Number(quotaValue);
      if (!Number.isFinite(numericQuota) || numericQuota <= 0) {
        setError("请输入大于 0 的有效配额数值");
        return;
      }
    }

    setSaving(true);
    try {
      await onSubmit(
        {
          username: cleanUser,
          password: password || undefined,
          role,
          permission,
          rootPath,
          quotaUnit,
          quotaValue: numericQuota,
        },
        isEdit
      );
      onClose();
    } catch (err: any) {
      setError(err?.message || "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const sampleUserSlug = username.trim() || "username";

  return (
    <Dialog
      open={open}
      onClose={saving ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      PaperProps={{
        sx: {
          borderRadius: 3,
          backgroundColor: "#141625",
          backgroundImage: "none",
          border: "1px solid rgba(255, 255, 255, 0.1)",
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.65)",
        },
      }}
    >
      <DialogTitle
        sx={{
          px: 3,
          py: 2.2,
          fontWeight: 700,
          fontSize: "1.15rem",
          borderBottom: "1px solid rgba(255, 255, 255, 0.07)",
        }}
      >
        {isEdit ? `编辑用户: ${editingUser?.username}` : "新建用户"}
      </DialogTitle>

      <DialogContent sx={{ px: 3, py: 3 }}>
        <Stack spacing={2.6} sx={{ mt: 0.5 }}>
          {error && (
            <Alert severity="error" sx={{ borderRadius: 2 }}>
              {error}
            </Alert>
          )}

          {!isEdit && (
            <Box>
              <Typography
                variant="caption"
                sx={{ color: "rgba(255,255,255,0.6)", mb: 0.8, display: "block" }}
              >
                用户名
              </Typography>
              <TextField
                placeholder="输入登录用户名 (如 ledger)"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                fullWidth
                size="medium"
                autoFocus
              />
            </Box>
          )}

          <TextField
            placeholder={
              isEdit ? "修改密码 (留空则保持不变)" : "设置初始登录密码 (至少 4 位)"
            }
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            fullWidth
            autoComplete="new-password"
            InputProps={{
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    edge="end"
                    size="small"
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

          <Box>
            <Typography
              variant="body2"
              sx={{ color: "rgba(255,255,255,0.65)", mb: 0.5 }}
            >
              账号角色
            </Typography>
            <RadioGroup
              row
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
            >
              <FormControlLabel
                value="user"
                disabled={isSelf}
                control={<Radio size="small" />}
                label="普通用户"
                sx={{ mr: 3 }}
              />
              <FormControlLabel
                value="admin"
                control={<Radio size="small" />}
                label="超级管理员"
              />
            </RadioGroup>
          </Box>

          <Box>
            <Typography
              variant="body2"
              sx={{ color: "rgba(255,255,255,0.65)", mb: 0.5 }}
            >
              权限模式
            </Typography>
            <RadioGroup
              row
              value={permission}
              onChange={(e) => setPermission(e.target.value as UserPermission)}
            >
              <FormControlLabel
                value="RW"
                control={<Radio size="small" />}
                label="读写权限 (RW)"
                sx={{ mr: 3 }}
              />
              <FormControlLabel
                value="RO"
                control={<Radio size="small" />}
                label="只读模式 (RO)"
              />
            </RadioGroup>
          </Box>

          <Box>
            <Typography
              variant="body2"
              sx={{ color: "rgba(255,255,255,0.65)", mb: 1 }}
            >
              存储根目录前缀 (rootPath)
            </Typography>
            <TextField
              placeholder='留空代表全桶根目录，或输入如 ServerlessLedger/'
              value={rootPath}
              onChange={(e) => setRootPath(e.target.value)}
              fullWidth
            />
            <Stack
              direction="row"
              spacing={1}
              sx={{ mt: 1.2, flexWrap: "wrap", rowGap: 1 }}
            >
              <Button
                variant="outlined"
                size="small"
                sx={presetButtonSx}
                onClick={() => setRootPath("")}
              >
                全桶根目录 ("")
              </Button>
              <Button
                variant="outlined"
                size="small"
                sx={presetButtonSx}
                onClick={() => setRootPath(`users/${sampleUserSlug}/`)}
              >
                用户专属目录 ("users/...")
              </Button>
              <Button
                variant="outlined"
                size="small"
                sx={presetButtonSx}
                onClick={() => setRootPath("shared/public/")}
              >
                公共共享 ("shared/public/")
              </Button>
            </Stack>
          </Box>

          <Box>
            <Typography
              variant="body2"
              sx={{ color: "rgba(255,255,255,0.65)", mb: 1 }}
            >
              存储配额限制 (Quota)
            </Typography>
            <Stack direction="row" spacing={1.5}>
              <Select
                value={quotaUnit}
                onChange={(e) => {
                  const next = e.target.value as QuotaUnit;
                  setQuotaUnit(next);
                  if (next === "MB" && (!quotaValue || Number(quotaValue) <= 0)) {
                    setQuotaValue("500");
                  } else if (
                    next === "GB" &&
                    (!quotaValue || Number(quotaValue) > 1024)
                  ) {
                    setQuotaValue("10");
                  }
                }}
                sx={{ minWidth: 150 }}
              >
                <MenuItem value="MB">按 MB 设定</MenuItem>
                <MenuItem value="GB">按 GB 设定</MenuItem>
                <MenuItem value="unlimited">不限配额</MenuItem>
              </Select>

              <TextField
                type="number"
                fullWidth
                disabled={quotaUnit === "unlimited"}
                value={quotaUnit === "unlimited" ? "" : quotaValue}
                placeholder={quotaUnit === "unlimited" ? "无容量上限" : "输入数值"}
                onChange={(e) => setQuotaValue(e.target.value)}
                inputProps={{ min: 1, step: "any" }}
                InputProps={{
                  endAdornment:
                    quotaUnit !== "unlimited" ? (
                      <InputAdornment position="end">{quotaUnit}</InputAdornment>
                    ) : undefined,
                }}
              />
            </Stack>
          </Box>
        </Stack>
      </DialogContent>

      <DialogActions
        sx={{
          px: 3,
          py: 2,
          borderTop: "1px solid rgba(255, 255, 255, 0.07)",
        }}
      >
        <Button
          onClick={onClose}
          disabled={saving}
          sx={{ color: "rgba(255,255,255,0.8)", mr: 1 }}
        >
          取消
        </Button>
        <Button
          variant="contained"
          onClick={handleSave}
          disabled={saving}
          sx={{
            px: 3,
            py: 0.9,
            borderRadius: 2,
            fontWeight: 700,
            background: "linear-gradient(90deg, #6d61f2 0%, #8367ff 100%)",
          }}
        >
          {saving ? "保存中..." : "保 存"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
