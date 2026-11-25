// TextPadDrawer.tsx
import React, { useState } from "react";
import {
  Box,
  Button,
  Drawer,
  TextField,
  Typography,
  IconButton,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { useUploadEnqueue } from "./app/transferQueue";

interface TextPadDrawerProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  cwd: string;
  onUpload: () => void;
}

const TextPadDrawer: React.FC<TextPadDrawerProps> = ({
  open,
  setOpen,
  cwd,
  onUpload,
}) => {
  const [noteText, setNoteText] = useState("");
  const [noteName, setNoteName] = useState("新建笔记.txt");
  const uploadEnqueue = useUploadEnqueue();

  const isInvalidNoteName =
    !noteName.trim() ||
    noteName.trim() === "." ||
    noteName.trim() === ".." ||
    noteName.includes("/") ||
    noteName.includes("\\");

  const handleSaveNote = () => {
    if (isInvalidNoteName) return;
    const cleanName = noteName.trim();
    const fileBlob = new Blob([noteText], { type: "text/plain" });
    const file = new File([fileBlob], cleanName, { type: "text/plain" });
    uploadEnqueue({ file, basedir: cwd });
    onUpload(); // Refresh file list after upload
    setOpen(false); // Close drawer
    setNoteText(""); // Reset
    setNoteName("新建笔记.txt");
  };

  return (
    <Drawer anchor="right" open={open} onClose={() => setOpen(false)}>
      <Box sx={{ width: 400, padding: 2, display: "flex", flexDirection: "column", height: "100%" }}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 2 }}>
          <Typography variant="h6">笔记本</Typography>
          <IconButton onClick={() => setOpen(false)}>
            <CloseIcon />
          </IconButton>
        </Box>

        <TextField
          label="文件名"
          value={noteName}
          onChange={(e) => setNoteName(e.target.value)}
          error={isInvalidNoteName}
          helperText={isInvalidNoteName ? "请输入合法文件名（不能含斜杠或 ..）" : ""}
          fullWidth
          sx={{ mb: 2 }}
        />

        <TextField
          label="写点什么吧..."
          multiline
          rows={15}
          variant="outlined"
          value={noteText}
          onChange={(e) => setNoteText(e.target.value)}
          fullWidth
        />

        <Button
          variant="contained"
          sx={{ mt: 2 }}
          onClick={handleSaveNote}
          disabled={!noteText.trim() || isInvalidNoteName}
        >
          保存或更新笔记
        </Button>
      </Box>
    </Drawer>
  );
};

export default TextPadDrawer;
