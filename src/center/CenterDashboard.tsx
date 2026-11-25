// src/center/CenterDashboard.tsx
import React, { useCallback, useEffect, useState } from "react";
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Grid,
  IconButton,
  LinearProgress,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  AdminPanelSettings as AdminPanelSettingsIcon,
  CheckCircle as CheckCircleIcon,
  DeleteOutline as DeleteOutlineIcon,
  Dns as DnsIcon,
  Edit as EditIcon,
  Folder as FolderIcon,
  FolderOpen as FolderOpenIcon,
  Group as GroupIcon,
  InfoOutlined as InfoOutlinedIcon,
  Key as KeyIcon,
  Logout as LogoutIcon,
  PersonAddAlt1 as PersonAddIcon,
  Refresh as RefreshIcon,
  Shield as ShieldIcon,
  Sync as SyncIcon,
  VerifiedUser as VerifiedUserIcon,
} from "@mui/icons-material";
import { humanReadableSize } from "../app/utils";
import {
  createCenterUser,
  deleteCenterUser,
  fetchCenterUsers,
  logoutCenter,
  PublicUserInfo,
  recalibrateAllStorage,
  recalibrateUserStorage,
  updateCenterUser,
  UpsertUserPayload,
  UsersSummaryResponse,
} from "./api";
import UserFormDialog from "./UserFormDialog";
import ResetPasswordDialog from "./ResetPasswordDialog";

interface CenterDashboardProps {
  currentAdmin: PublicUserInfo;
  onLogout: () => void;
  onNavigateHome: () => void;
  onNotify: (msg: string) => void;
}

interface StatCardProps {
  icon: React.ReactNode;
  iconBg: string;
  iconBorder: string;
  label: string;
  tooltip?: string;
  value: string | number;
}

function StatCard({
  icon,
  iconBg,
  iconBorder,
  label,
  tooltip,
  value,
}: StatCardProps) {
  return (
    <Paper
      sx={{
        p: 2.5,
        borderRadius: 3,
        display: "flex",
        alignItems: "center",
        gap: 2.2,
        backgroundColor: "rgba(18, 20, 34, 0.82)",
        border: "1px solid rgba(255, 255, 255, 0.07)",
        boxShadow: "0 8px 32px rgba(0, 0, 0, 0.35)",
      }}
    >
      <Box
        sx={{
          width: 48,
          height: 48,
          borderRadius: 2.5,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: iconBg,
          border: `1px solid ${iconBorder}`,
          flexShrink: 0,
        }}
      >
        {icon}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" alignItems="center" spacing={0.6}>
          <Typography
            variant="caption"
            sx={{ color: "rgba(255, 255, 255, 0.55)", fontSize: "0.78rem" }}
          >
            {label}
          </Typography>
          {tooltip && (
            <Tooltip title={tooltip} arrow>
              <InfoOutlinedIcon
                sx={{
                  fontSize: 14,
                  color: "rgba(255, 255, 255, 0.45)",
                  cursor: "help",
                }}
              />
            </Tooltip>
          )}
        </Stack>
        <Typography
          variant="h5"
          sx={{ fontWeight: 800, color: "#fff", mt: 0.2, lineHeight: 1.2 }}
        >
          {value}
        </Typography>
      </Box>
    </Paper>
  );
}

export default function CenterDashboard({
  currentAdmin,
  onLogout,
  onNavigateHome,
  onNotify,
}: CenterDashboardProps) {
  const [summary, setSummary] = useState<UsersSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [calibratingAll, setCalibratingAll] = useState(false);
  const [calibratingUser, setCalibratingUser] = useState<string | null>(null);
  const [togglingUser, setTogglingUser] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<PublicUserInfo | null>(null);
  const [resetPwdUser, setResetPwdUser] = useState<PublicUserInfo | null>(null);
  const [deletingUser, setDeletingUser] = useState<PublicUserInfo | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetchCenterUsers();
        setSummary(res);
      } catch (err: any) {
        onNotify(err?.message || "加载用户列表失败");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  const users = summary?.users || [];
  const enabledCount = users.filter((u) => u.enabled).length;
  const adminCount = users.filter((u) => u.role === "admin").length;
  const totalPhysicalBytes = summary?.totalPhysicalBytes || 0;

  const handleCalibrateAll = async () => {
    setCalibratingAll(true);
    try {
      const updated = await recalibrateAllStorage();
      setSummary(updated);
      onNotify("已完成全桶与所有用户存储空间校准");
    } catch (err: any) {
      onNotify(err?.message || "空间校准失败");
    } finally {
      setCalibratingAll(false);
    }
  };

  const handleCalibrateSingle = async (username: string) => {
    setCalibratingUser(username);
    try {
      const updated = await recalibrateUserStorage(username);
      setSummary(updated);
      onNotify(`已完成用户 "${username}" 的存储空间校准`);
    } catch (err: any) {
      onNotify(err?.message || "校准失败");
    } finally {
      setCalibratingUser(null);
    }
  };

  const handleToggleEnabled = async (
    user: PublicUserInfo,
    nextEnabled: boolean
  ) => {
    if (user.username === currentAdmin.username) {
      onNotify("不能停用当前正在登录的管理员账号");
      return;
    }
    setTogglingUser(user.username);
    try {
      const updated = await updateCenterUser({
        username: user.username,
        enabled: nextEnabled,
      });
      setSummary(updated);
      onNotify(
        `账号 "${user.username}" 已${nextEnabled ? "启用" : "停用"}`
      );
    } catch (err: any) {
      onNotify(err?.message || "状态更新失败");
    } finally {
      setTogglingUser(null);
    }
  };

  const handleUpsertSubmit = async (
    payload: UpsertUserPayload,
    isEdit: boolean
  ) => {
    const updated = isEdit
      ? await updateCenterUser(payload)
      : await createCenterUser(payload);
    setSummary(updated);
    onNotify(
      isEdit
        ? `已保存用户 "${payload.username}" 的配置`
        : `已成功创建用户 "${payload.username}"`
    );
  };

  const handleResetPassword = async (username: string, newPassword: string) => {
    const updated = await updateCenterUser({
      username,
      password: newPassword,
    });
    setSummary(updated);
    onNotify(`已更新用户 "${username}" 的登录密码`);
  };

  const handleConfirmDelete = async () => {
    if (!deletingUser) return;
    setDeletingBusy(true);
    try {
      const updated = await deleteCenterUser(deletingUser.username);
      setSummary(updated);
      onNotify(`已删除用户 "${deletingUser.username}"`);
      setDeletingUser(null);
    } catch (err: any) {
      onNotify(err?.message || "删除用户失败");
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleLogoutClick = async () => {
    await logoutCenter();
    onLogout();
  };

  return (
    <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      {/* Top Bar */}
      <Box
        sx={{
          px: { xs: 2, md: 3.5 },
          py: 1.5,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 1.5,
          backgroundColor: "rgba(13, 15, 26, 0.85)",
          backdropFilter: "blur(20px)",
          WebkitBackdropFilter: "blur(20px)",
          borderBottom: "1px solid rgba(255, 255, 255, 0.07)",
          position: "sticky",
          top: 0,
          zIndex: 100,
        }}
      >
        <Stack direction="row" alignItems="center" spacing={1.5}>
          <Box
            sx={{
              width: 36,
              height: 36,
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "rgba(115, 103, 240, 0.2)",
              border: "1px solid rgba(138, 128, 255, 0.35)",
            }}
          >
            <AdminPanelSettingsIcon sx={{ color: "#9c92ff", fontSize: 20 }} />
          </Box>
          <Typography
            variant="subtitle1"
            sx={{ fontWeight: 800, letterSpacing: 0.2, color: "#fff" }}
          >
            FlareDrive-Pro
          </Typography>
          <Chip
            label="控制中心"
            size="small"
            sx={{
              height: 22,
              fontSize: "0.73rem",
              fontWeight: 600,
              color: "#a8a0ff",
              backgroundColor: "rgba(115, 103, 240, 0.16)",
              border: "1px solid rgba(115, 103, 240, 0.32)",
            }}
          />
        </Stack>

        <Stack direction="row" alignItems="center" spacing={1.2}>
          <Button
            variant="outlined"
            size="small"
            startIcon={<FolderIcon fontSize="small" />}
            onClick={onNavigateHome}
            sx={{
              borderRadius: 2,
              px: 1.6,
              py: 0.65,
              color: "rgba(255,255,255,0.88)",
              borderColor: "rgba(255,255,255,0.14)",
              backgroundColor: "rgba(255,255,255,0.03)",
              textTransform: "none",
              "&:hover": {
                borderColor: "rgba(255,255,255,0.3)",
                backgroundColor: "rgba(255,255,255,0.08)",
              },
            }}
          >
            返回网盘
          </Button>

          <Tooltip title="刷新列表">
            <IconButton
              size="small"
              onClick={() => loadData()}
              sx={{
                width: 34,
                height: 34,
                borderRadius: 2,
                border: "1px solid rgba(255,255,255,0.14)",
                backgroundColor: "rgba(255,255,255,0.03)",
              }}
            >
              <RefreshIcon fontSize="small" />
            </IconButton>
          </Tooltip>

          <Button
            variant="contained"
            size="small"
            startIcon={<PersonAddIcon fontSize="small" />}
            onClick={() => {
              setEditingUser(null);
              setFormOpen(true);
            }}
            sx={{
              borderRadius: 2,
              px: 1.8,
              py: 0.65,
              fontWeight: 700,
              textTransform: "none",
              background: "linear-gradient(90deg, #6d61f2 0%, #8668ff 100%)",
              boxShadow: "0 4px 16px rgba(114, 102, 255, 0.35)",
            }}
          >
            新建用户
          </Button>

          <Chip
            icon={
              <VerifiedUserIcon
                sx={{ fontSize: "16px !important", color: "#b7b0ff !important" }}
              />
            }
            label={currentAdmin.username}
            sx={{
              height: 34,
              px: 0.6,
              borderRadius: 999,
              fontWeight: 600,
              backgroundColor: "rgba(255,255,255,0.05)",
              border: "1px solid rgba(255,255,255,0.12)",
              color: "#fff",
            }}
          />

          <Tooltip title="退出控制中心">
            <IconButton
              size="small"
              onClick={handleLogoutClick}
              sx={{
                width: 34,
                height: 34,
                borderRadius: 2,
                color: "#ff6b6b",
                border: "1px solid rgba(255, 107, 107, 0.3)",
                backgroundColor: "rgba(255, 107, 107, 0.06)",
                "&:hover": {
                  backgroundColor: "rgba(255, 107, 107, 0.16)",
                },
              }}
            >
              <LogoutIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Stack>
      </Box>

      {/* Main Content */}
      <Container maxWidth="xl" sx={{ py: 3.5, flexGrow: 1 }}>
        {/* 4 Summary Cards */}
        <Grid container spacing={2.5}>
          <Grid item xs={12} sm={6} lg={3}>
            <StatCard
              icon={<GroupIcon sx={{ color: "#8c82ff" }} />}
              iconBg="rgba(115, 103, 240, 0.16)"
              iconBorder="rgba(115, 103, 240, 0.3)"
              label="用户总数"
              value={users.length}
            />
          </Grid>
          <Grid item xs={12} sm={6} lg={3}>
            <StatCard
              icon={<CheckCircleIcon sx={{ color: "#28c76f" }} />}
              iconBg="rgba(40, 199, 111, 0.14)"
              iconBorder="rgba(40, 199, 111, 0.3)"
              label="正常启用账号"
              value={enabledCount}
            />
          </Grid>
          <Grid item xs={12} sm={6} lg={3}>
            <StatCard
              icon={<DnsIcon sx={{ color: "#ff9f43" }} />}
              iconBg="rgba(255, 159, 67, 0.14)"
              iconBorder="rgba(255, 159, 67, 0.3)"
              label="总已用物理存储"
              tooltip="R2 存储桶实际已用物理存储（自动去重重叠目录前缀的统计，不含系统元数据）"
              value={humanReadableSize(totalPhysicalBytes)}
            />
          </Grid>
          <Grid item xs={12} sm={6} lg={3}>
            <StatCard
              icon={<ShieldIcon sx={{ color: "#ea5455" }} />}
              iconBg="rgba(234, 84, 85, 0.15)"
              iconBorder="rgba(234, 84, 85, 0.3)"
              label="管理权限账号"
              value={adminCount}
            />
          </Grid>
        </Grid>

        {/* User Table Card */}
        <Paper
          sx={{
            mt: 3,
            borderRadius: 3,
            overflow: "hidden",
            backgroundColor: "rgba(18, 20, 34, 0.84)",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            boxShadow: "0 12px 40px rgba(0, 0, 0, 0.42)",
          }}
        >
          <Box
            sx={{
              px: 3,
              py: 2.5,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 2,
              borderBottom: "1px solid rgba(255, 255, 255, 0.07)",
            }}
          >
            <Box>
              <Typography variant="h6" sx={{ fontWeight: 700, fontSize: "1.08rem" }}>
                用户账号与存储配额列表 ({users.length})
              </Typography>
              <Typography
                variant="caption"
                sx={{ color: "rgba(255, 255, 255, 0.45)", display: "block", mt: 0.3 }}
              >
                零外部数据库依赖 · AES-256-GCM 密文存储 · RFC 4331 存储配额
              </Typography>
            </Box>

            <Button
              variant="outlined"
              size="small"
              disabled={calibratingAll || loading}
              startIcon={
                calibratingAll ? (
                  <CircularProgress size={14} color="inherit" />
                ) : (
                  <SyncIcon fontSize="small" />
                )
              }
              onClick={handleCalibrateAll}
              sx={{
                borderRadius: 2,
                px: 1.8,
                py: 0.7,
                textTransform: "none",
                color: "#a8a0ff",
                borderColor: "rgba(138, 128, 255, 0.35)",
                backgroundColor: "rgba(115, 103, 240, 0.08)",
                "&:hover": {
                  borderColor: "#a8a0ff",
                  backgroundColor: "rgba(115, 103, 240, 0.16)",
                },
              }}
            >
              一键校准全部空间
            </Button>
          </Box>

          {loading ? (
            <Box sx={{ py: 8, display: "flex", justifyContent: "center" }}>
              <CircularProgress />
            </Box>
          ) : (
            <TableContainer>
              <Table sx={{ minWidth: 920 }}>
                <TableHead>
                  <TableRow
                    sx={{
                      "& th": {
                        color: "rgba(255, 255, 255, 0.5)",
                        fontSize: "0.78rem",
                        fontWeight: 600,
                        borderBottom: "1px solid rgba(255, 255, 255, 0.07)",
                        py: 1.6,
                      },
                    }}
                  >
                    <TableCell sx={{ pl: 3 }}>用户名</TableCell>
                    <TableCell>角色</TableCell>
                    <TableCell>根目录 (rootPath)</TableCell>
                    <TableCell>权限</TableCell>
                    <TableCell sx={{ minWidth: 260 }}>
                      存储空间 (已用 / 配额)
                    </TableCell>
                    <TableCell>状态</TableCell>
                    <TableCell align="right" sx={{ pr: 3 }}>
                      操作
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {users.map((u) => {
                    const isSelf = u.username === currentAdmin.username;
                    const hasQuota =
                      u.quotaBytes !== null && u.quotaBytes > 0;
                    const rawPct = hasQuota
                      ? (u.usedBytes / (u.quotaBytes as number)) * 100
                      : 0;
                    const displayPct = hasQuota
                      ? Math.min(100, Math.round(rawPct))
                      : 0;
                    const barColor =
                      rawPct >= 95
                        ? "#ea5455"
                        : rawPct >= 80
                        ? "#ff9f43"
                        : "#6b7cff";

                    return (
                      <TableRow
                        key={u.username}
                        hover
                        sx={{
                          "& td": {
                            borderBottom:
                              "1px solid rgba(255, 255, 255, 0.05)",
                            py: 2,
                          },
                          "&:last-child td": { borderBottom: "none" },
                        }}
                      >
                        {/* Username */}
                        <TableCell sx={{ pl: 3 }}>
                          <Typography
                            variant="body2"
                            sx={{
                              fontWeight: 700,
                              color: u.enabled
                                ? "#fff"
                                : "rgba(255,255,255,0.45)",
                            }}
                          >
                            {u.username}
                          </Typography>
                        </TableCell>

                        {/* Role */}
                        <TableCell>
                          {u.role === "admin" ? (
                            <Chip
                              label="超级管理员"
                              size="small"
                              sx={{
                                height: 24,
                                fontSize: "0.74rem",
                                fontWeight: 600,
                                color: "#b6aeff",
                                backgroundColor: "rgba(115, 103, 240, 0.2)",
                                border:
                                  "1px solid rgba(138, 128, 255, 0.35)",
                              }}
                            />
                          ) : (
                            <Chip
                              label="普通用户"
                              size="small"
                              sx={{
                                height: 24,
                                fontSize: "0.74rem",
                                color: "rgba(255, 255, 255, 0.75)",
                                backgroundColor: "rgba(255, 255, 255, 0.07)",
                                border:
                                  "1px solid rgba(255, 255, 255, 0.12)",
                              }}
                            />
                          )}
                        </TableCell>

                        {/* rootPath */}
                        <TableCell>
                          <Stack
                            direction="row"
                            alignItems="center"
                            spacing={0.8}
                          >
                            <FolderOpenIcon
                              sx={{
                                fontSize: 16,
                                color: "rgba(255,255,255,0.45)",
                              }}
                            />
                            <Typography
                              variant="body2"
                              sx={{
                                fontFamily: "monospace",
                                fontSize: "0.82rem",
                                color: u.rootPath
                                  ? "rgba(255,255,255,0.85)"
                                  : "rgba(255,255,255,0.65)",
                              }}
                            >
                              {u.rootPath ? u.rootPath : "[全桶根目录]"}
                            </Typography>
                          </Stack>
                        </TableCell>

                        {/* Permission */}
                        <TableCell>
                          {u.permission === "RW" ? (
                            <Chip
                              label="读写 (RW)"
                              size="small"
                              sx={{
                                height: 24,
                                fontSize: "0.74rem",
                                fontWeight: 600,
                                color: "#4cd97b",
                                backgroundColor: "rgba(40, 199, 111, 0.12)",
                                border:
                                  "1px solid rgba(40, 199, 111, 0.35)",
                              }}
                            />
                          ) : (
                            <Chip
                              label="只读 (RO)"
                              size="small"
                              sx={{
                                height: 24,
                                fontSize: "0.74rem",
                                fontWeight: 600,
                                color: "#ffb74d",
                                backgroundColor: "rgba(255, 159, 67, 0.12)",
                                border:
                                  "1px solid rgba(255, 159, 67, 0.35)",
                              }}
                            />
                          )}
                        </TableCell>

                        {/* Storage Space */}
                        <TableCell>
                          <Box sx={{ maxWidth: 260 }}>
                            <Stack
                              direction="row"
                              justifyContent="space-between"
                              alignItems="baseline"
                              sx={{ mb: 0.7 }}
                            >
                              <Typography
                                variant="caption"
                                sx={{
                                  fontWeight: 600,
                                  color: "rgba(255,255,255,0.9)",
                                }}
                              >
                                {humanReadableSize(u.usedBytes)}
                              </Typography>
                              <Typography
                                variant="caption"
                                sx={{ color: "rgba(255,255,255,0.5)" }}
                              >
                                {hasQuota
                                  ? `${humanReadableSize(
                                      u.quotaBytes as number
                                    )} (${Math.round(rawPct)}%)`
                                  : "不限配额"}
                              </Typography>
                            </Stack>
                            <LinearProgress
                              variant="determinate"
                              value={hasQuota ? displayPct : 0}
                              sx={{
                                height: 5,
                                borderRadius: 3,
                                backgroundColor: "rgba(255,255,255,0.08)",
                                "& .MuiLinearProgress-bar": {
                                  borderRadius: 3,
                                  backgroundColor: barColor,
                                },
                              }}
                            />
                          </Box>
                        </TableCell>

                        {/* Enabled Switch */}
                        <TableCell>
                          <Tooltip
                            title={
                              isSelf
                                ? "当前登录管理员不可停用"
                                : u.enabled
                                ? "点击停用该账号"
                                : "点击启用该账号"
                            }
                          >
                            <span>
                              <Switch
                                size="small"
                                checked={u.enabled}
                                disabled={
                                  isSelf || togglingUser === u.username
                                }
                                onChange={(e) =>
                                  handleToggleEnabled(u, e.target.checked)
                                }
                              />
                            </span>
                          </Tooltip>
                        </TableCell>

                        {/* Actions */}
                        <TableCell align="right" sx={{ pr: 2.5 }}>
                          <Stack
                            direction="row"
                            spacing={0.5}
                            justifyContent="flex-end"
                          >
                            <Tooltip title="校准该用户已用空间">
                              <span>
                                <IconButton
                                  size="small"
                                  disabled={calibratingUser === u.username}
                                  onClick={() =>
                                    handleCalibrateSingle(u.username)
                                  }
                                  sx={{ color: "#8c82ff" }}
                                >
                                  {calibratingUser === u.username ? (
                                    <CircularProgress
                                      size={16}
                                      color="inherit"
                                    />
                                  ) : (
                                    <SyncIcon fontSize="small" />
                                  )}
                                </IconButton>
                              </span>
                            </Tooltip>

                            <Tooltip title="编辑用户配置与配额">
                              <IconButton
                                size="small"
                                onClick={() => {
                                  setEditingUser(u);
                                  setFormOpen(true);
                                }}
                                sx={{ color: "rgba(255,255,255,0.78)" }}
                              >
                                <EditIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>

                            <Tooltip title="凭证管理与快捷重置密码">
                              <IconButton
                                size="small"
                                onClick={() => setResetPwdUser(u)}
                                sx={{ color: "rgba(255,255,255,0.78)" }}
                              >
                                <KeyIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>

                            <Tooltip
                              title={
                                isSelf
                                  ? "不可删除当前登录管理员"
                                  : "删除用户账号"
                              }
                            >
                              <span>
                                <IconButton
                                  size="small"
                                  disabled={isSelf}
                                  onClick={() => setDeletingUser(u)}
                                  sx={{
                                    color: isSelf
                                      ? "rgba(255,255,255,0.2)"
                                      : "#ff5c5c",
                                  }}
                                >
                                  <DeleteOutlineIcon fontSize="small" />
                                </IconButton>
                              </span>
                            </Tooltip>
                          </Stack>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </Paper>
      </Container>

      {/* Create / Edit User Dialog */}
      <UserFormDialog
        open={formOpen}
        editingUser={editingUser}
        currentAdminUsername={currentAdmin.username}
        onClose={() => setFormOpen(false)}
        onSubmit={handleUpsertSubmit}
      />

      {/* Reset Password / WebDAV Credentials Dialog */}
      <ResetPasswordDialog
        open={Boolean(resetPwdUser)}
        user={resetPwdUser}
        onClose={() => setResetPwdUser(null)}
        onResetPassword={handleResetPassword}
        onNotify={onNotify}
      />

      {/* Delete User Confirmation Dialog */}
      <Dialog
        open={Boolean(deletingUser)}
        onClose={deletingBusy ? undefined : () => setDeletingUser(null)}
        PaperProps={{
          sx: {
            borderRadius: 3,
            backgroundColor: "#141625",
            backgroundImage: "none",
            border: "1px solid rgba(255, 255, 255, 0.1)",
          },
        }}
      >
        <DialogTitle sx={{ fontWeight: 700 }}>
          确认删除用户: {deletingUser?.username}
        </DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ color: "rgba(255,255,255,0.72)" }}>
            确定要移除账号 <strong>{deletingUser?.username}</strong> 吗？
            <br />
            此操作仅移除该账号的登录凭证与配额配置，不会删除 R2 存储桶中的任何物理文件。
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            onClick={() => setDeletingUser(null)}
            disabled={deletingBusy}
          >
            取消
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={deletingBusy}
            onClick={handleConfirmDelete}
          >
            {deletingBusy ? "删除中..." : "确认删除"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
