"use client";
import {
  FiPlus,
  FiMenu,
  FiUser,
  FiTrash2,
  FiEdit2,
  FiCheck,
  FiLogOut,
  FiX,
  FiSun,
  FiMoon,
  FiMonitor,
} from "react-icons/fi";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getProfileData, handleSignOut } from "@/actions/getProfileData";
import { useTheme } from "@/components/ThemeProvider";

let cachedUserData = null;
let cachedRecentChats = null;

const THEME_OPTIONS = [
  { id: "light", label: "Light", icon: FiSun },
  { id: "auto", label: "Auto", icon: FiMonitor },
  { id: "dark", label: "Dark", icon: FiMoon },
];

export default function Sidebar(props) {
  const { collapsed, onToggle, chatId, titleChanged, onChatRenamed } = props;
  const router = useRouter();
  const [resent, setresent] = useState(() => cachedRecentChats || []);
  const [showAccountCard, setShowAccountCard] = useState(false);
  const [userData, setUserData] = useState(() => cachedUserData || {});
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [isCreatingChat, setIsCreatingChat] = useState(false);
  const [editingChatId, setEditingChatId] = useState(null);
  const [editingName, setEditingName] = useState("");
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameError, setRenameError] = useState("");
  const editInputRef = useRef(null);
  const isSubmittingRenameRef = useRef(false);
  const { theme, setTheme } = useTheme();
  const isExpanded = !collapsed || mobileDrawerOpen;

  useEffect(() => {
    if (mobileDrawerOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
      setShowAccountCard(false);
    }

    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileDrawerOpen]);

  useEffect(() => {
    if (!chatId) return;

    const requestOptions = {
      method: "GET",
      redirect: "follow",
    };

    fetch(`/api/chat/resent?chatId=${chatId}`, requestOptions)
      .then((response) => response.json())
      .then((result) => {
        if (Array.isArray(result.resent)) {
          cachedRecentChats = result.resent;
          setresent(result.resent);
        }
      })
      .catch((error) => console.error(error));
  }, [chatId, titleChanged]);

  useEffect(() => {
    if (editingChatId && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingChatId]);

  useEffect(() => {
    if (cachedUserData) return;
    const loadProfileData = async () => {
      const data = await getProfileData();
      cachedUserData = data;
      setUserData(data);
    };
    loadProfileData();
  }, []);
  const handleShowProfile = async () => {
    setShowAccountCard(!showAccountCard);
  };

  const handleNewChat = async () => {
    if (isCreatingChat) return;
    setIsCreatingChat(true);
    try {
      const response = await fetch(`/api/chat/createNewChat`);
      const data = await response.json();
      setMobileDrawerOpen(false);
      if (data.chatId && data.chatId !== chatId) {
        sessionStorage.setItem("pendingNewChatId", String(data.chatId));
        router.push(`/chat/${data.chatId}`);
      }
    } catch (error) {
      console.error("Error creating new chat:", error);
    } finally {
      setIsCreatingChat(false);
    }
  };

  const handleDeleteChat = async (chatId) => {
    try {
      const response = await fetch(`/api/chat/deleteChat`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ chatID: chatId }),
      });

      if (!response.ok) {
        throw new Error(`API error: ${response.status}`);
      }

      // Remove the deleted chat from the recent chats list
      setresent((prev) => {
        const updated = prev.filter((chat) => chat._id !== chatId);
        cachedRecentChats = updated;
        return updated;
      });
      //reload the page
      window.location.reload();
    } catch (error) {
      console.error("Error deleting chat:", error);
    }
  };

  const startEditing = (chat) => {
    setEditingChatId(chat._id);
    setEditingName(chat.chatName || "");
    setRenameError("");
  };

  const cancelEditing = () => {
    setEditingChatId(null);
    setEditingName("");
    setRenameError("");
  };

  const closeMobileDrawer = () => {
    setMobileDrawerOpen(false);
    cancelEditing();
  };

  const handleDesktopToggle = () => {
    if (!collapsed) {
      cancelEditing();
    }
    onToggle?.();
  };

  const handleRenameChat = async (targetChatId) => {
    if (isSubmittingRenameRef.current) return;

    const trimmedName = editingName.replace(/\s+/g, " ").trim();
    const currentChat = resent.find((c) => c._id === targetChatId);

    if (!trimmedName) {
      setRenameError("Chat name cannot be empty");
      return;
    }

    if (trimmedName.toLowerCase() === "new chat") {
      setRenameError('Chat name cannot be "New Chat"');
      return;
    }

    if (currentChat && trimmedName === currentChat.chatName) {
      cancelEditing();
      return;
    }

    isSubmittingRenameRef.current = true;
    setIsRenaming(true);
    setRenameError("");

    try {
      const response = await fetch("/api/chat/renameChat", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          chatId: targetChatId,
          chatName: trimmedName,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || `API error: ${response.status}`);
      }

      const nextName = data?.chat?.chatName || trimmedName;
      setresent((prev) => {
        const updated = prev.map((chat) =>
          chat._id === targetChatId ? { ...chat, chatName: nextName } : chat,
        );
        cachedRecentChats = updated;
        return updated;
      });
      onChatRenamed?.(targetChatId, nextName);
      cancelEditing();
    } catch (error) {
      console.error("Error renaming chat:", error);
      setRenameError(error?.message || "Failed to rename chat");
    } finally {
      isSubmittingRenameRef.current = false;
      setIsRenaming(false);
    }
  };

  return (
    <>
      {/* Mobile Menu Button - Visible only on mobile */}
      <div
        className={`md:hidden fixed top-4 left-4 z-40 transition-opacity ${
          mobileDrawerOpen ? "opacity-0 pointer-events-none" : "opacity-100"
        }`}
      >
        <button
          onClick={() => setMobileDrawerOpen(!mobileDrawerOpen)}
          className="p-2 rounded-lg transition-colors bg-white border border-neutral-200 text-neutral-800 hover:bg-neutral-100 dark:bg-[#0f1115] dark:border-white/10 dark:text-white dark:hover:bg-white/10 shadow-sm"
          aria-label="Toggle menu"
        >
          <FiMenu size={22} />
        </button>
      </div>

      {/* Mobile Overlay - Closes drawer when clicked */}
      {mobileDrawerOpen && (
        <div
          className="md:hidden fixed inset-0 bg-black/40 dark:bg-black/50 z-30"
          onClick={closeMobileDrawer}
        />
      )}

      {/* Main Sidebar - Desktop & Mobile */}
      <aside
        className={`fixed md:relative top-0 left-0 h-full max-h-screen bg-neutral-50 dark:bg-[#0f1115] border-r border-neutral-200 dark:border-white/10 text-neutral-900 dark:text-white flex flex-col py-5 px-4 transition-transform duration-300 z-40 w-64 ${
          mobileDrawerOpen
            ? "translate-x-0"
            : "-translate-x-full md:translate-x-0"
        } ${collapsed ? "md:w-20" : "md:w-64"}`}
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <button
            onClick={handleDesktopToggle}
            className="hidden md:inline-block p-2 rounded-lg text-neutral-600 hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
            aria-label="Toggle sidebar"
          >
            <FiMenu size={20} />
          </button>
          {/* Close button for mobile */}
          <button
            onClick={closeMobileDrawer}
            className="md:hidden p-2 rounded-lg text-neutral-700 hover:bg-neutral-200/70 dark:text-white dark:hover:bg-white/10 transition-colors ml-auto"
            aria-label="Close menu"
          >
            <FiX size={22} />
          </button>
        </div>

        {/* New Chat Button */}
        <button
          onClick={handleNewChat}
          disabled={isCreatingChat}
          className={`mb-6 flex items-center justify-center gap-3 rounded-lg bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white/10 dark:hover:bg-white/15 py-2.5 transition-colors font-medium text-sm disabled:opacity-60 ${isExpanded ? "px-4" : "px-0"}`}
        >
          <FiPlus size={18} className="text-white/90" />
          {isExpanded && <span>{isCreatingChat ? "Opening..." : "New chat"}</span>}
        </button>

        {/* Chat History */}
        {isExpanded && (
          <div className="flex-1 space-y-2 overflow-y-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-neutral-300 dark:[&::-webkit-scrollbar-thumb]:bg-neutral-700">
            <p className="px-3 py-1.5 text-xs font-medium text-neutral-500 dark:text-white/50 uppercase tracking-wider">
              Recent
            </p>
            <div className="space-y-1">
              {resent.map((chat) => {
                if (chat.chatName === "New Chat") return null;
                const isActive = chat._id === chatId;
                const isEditing = editingChatId === chat._id;

                return (
                  <div
                    key={chat._id}
                    className={`group rounded-lg text-sm transition-colors ${
                      isActive
                        ? "bg-neutral-200/80 text-neutral-950 font-medium dark:bg-white/10 dark:text-white"
                        : "text-neutral-700 hover:bg-neutral-200/60 dark:text-white/70 dark:hover:bg-white/5"
                    }`}
                  >
                    {isEditing ? (
                      <div className="px-2.5 py-2">
                        <div className="flex items-center gap-1">
                          <input
                            ref={editInputRef}
                            type="text"
                            value={editingName}
                            maxLength={100}
                            readOnly={isRenaming}
                            onChange={(e) => {
                              setEditingName(e.target.value);
                              if (renameError) setRenameError("");
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleRenameChat(chat._id);
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                cancelEditing();
                              }
                            }}
                            onBlur={() => {
                              if (isSubmittingRenameRef.current) return;
                              const trimmed = editingName
                                .replace(/\s+/g, " ")
                                .trim();
                              if (
                                !trimmed ||
                                trimmed.toLowerCase() === "new chat"
                              ) {
                                cancelEditing();
                              } else {
                                handleRenameChat(chat._id);
                              }
                            }}
                            aria-label="Edit chat name"
                            className={`w-full min-w-0 rounded border border-neutral-300 bg-white px-2 py-1 text-sm font-normal text-neutral-900 focus:border-neutral-500 focus:outline-none dark:border-white/20 dark:bg-[#1b1c20] dark:text-white dark:focus:border-white/40 ${isRenaming ? "opacity-60" : ""}`}
                          />
                          <button
                            type="button"
                            disabled={isRenaming}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleRenameChat(chat._id)}
                            aria-label="Save chat name"
                            title="Save"
                            className="shrink-0 rounded p-1.5 text-emerald-600 hover:bg-neutral-200/80 dark:text-emerald-400 dark:hover:bg-white/10 disabled:opacity-50"
                          >
                            <FiCheck size={15} />
                          </button>
                          <button
                            type="button"
                            disabled={isRenaming}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={cancelEditing}
                            aria-label="Cancel editing"
                            title="Cancel"
                            className="shrink-0 rounded p-1.5 text-neutral-500 hover:bg-neutral-200/80 hover:text-neutral-800 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white disabled:opacity-50"
                          >
                            <FiX size={15} />
                          </button>
                        </div>
                        {renameError && (
                          <p className="mt-1 px-0.5 text-xs text-red-600 dark:text-red-400">
                            {renameError}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center justify-between">
                        <Link
                          href={`/chat/${chat._id}`}
                          onClick={() => setMobileDrawerOpen(false)}
                          className="flex min-w-0 flex-1 flex-col py-2.5 pl-3 pr-1"
                        >
                          <span className="truncate">{chat.chatName}</span>
                          <span className="mt-0.5 text-xs text-neutral-500 dark:text-white/45">
                            {new Date(chat.createdAt).toLocaleDateString(
                              "en-US",
                              {
                                month: "short",
                                day: "numeric",
                                year: "2-digit",
                              },
                            )}
                          </span>
                        </Link>

                        <div className="flex shrink-0 items-center pr-1">
                          <button
                            type="button"
                            onClick={() => startEditing(chat)}
                            aria-label="Rename chat"
                            title="Rename chat"
                            className="p-1.5 text-neutral-400 transition-colors hover:text-neutral-700 dark:text-white/50 dark:hover:text-white md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                          >
                            <FiEdit2 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteChat(chat._id)}
                            aria-label="Delete chat"
                            title="Delete chat"
                            className="p-1.5 text-neutral-400 transition-colors hover:text-red-600 dark:text-white/50 dark:hover:text-red-400 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                          >
                            <FiTrash2 size={15} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* User Section */}
        {showAccountCard && (
          <div className="absolute bottom-20 left-4 right-4 md:right-auto bg-white dark:bg-[#1b1c20] border border-neutral-200 dark:border-white/10 rounded-xl p-4 shadow-xl z-50 md:w-72">
            <div className="flex items-center gap-3">
              {userData?.image ? (
                <img
                  src={userData.image}
                  alt="Profile"
                  className="w-10 h-10 rounded-full object-cover"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-neutral-100 dark:bg-white/10 flex items-center justify-center">
                  <FiUser size={18} className="text-neutral-600 dark:text-white/70" />
                </div>
              )}
              <div className="min-w-0">
                <p className="font-medium text-sm text-neutral-900 dark:text-white truncate">
                  {userData?.name || "User"}
                </p>
                <p className="text-xs text-neutral-500 dark:text-white/60 break-all leading-4">
                  {userData?.email}
                </p>
              </div>
            </div>

            {/* Theme Switcher */}
            <div className="mt-4 pt-3 border-t border-neutral-200 dark:border-white/10">
              <p className="text-[11px] font-medium uppercase tracking-wider text-neutral-500 dark:text-white/50 mb-2">
                Theme
              </p>
              <div
                role="radiogroup"
                aria-label="Theme selection"
                className="grid grid-cols-3 gap-1 rounded-lg bg-neutral-100 dark:bg-white/5 p-1"
              >
                {THEME_OPTIONS.map(({ id, label, icon: Icon }) => {
                  const active = theme === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setTheme(id)}
                      className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-all ${
                        active
                          ? "bg-white text-neutral-900 shadow-sm dark:bg-white/15 dark:text-white"
                          : "text-neutral-600 hover:text-neutral-900 dark:text-white/60 dark:hover:text-white"
                      }`}
                    >
                      <Icon size={13} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              onClick={handleSignOut}
              className="flex gap-2.5 items-center justify-center py-2 px-3 mt-3 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-800 dark:bg-white/10 dark:hover:bg-white/15 dark:text-white text-sm font-medium transition-colors w-full"
            >
              <FiLogOut size={16} />
              <span>Logout</span>
            </button>
          </div>
        )}

        <div
          onClick={handleShowProfile}
          className={`pt-4 border-t border-neutral-200 dark:border-white/10 flex items-center gap-3 cursor-pointer ${isExpanded ? "" : "justify-center"}`}
        >
          <button
            type="button"
            className="w-9 h-9 rounded-full bg-neutral-200/80 hover:bg-neutral-200 dark:bg-white/10 dark:hover:bg-white/20 flex items-center justify-center transition-colors shrink-0 overflow-hidden"
          >
            {userData?.image ? (
              <img
                src={userData.image}
                alt="Profile"
                className="w-9 h-9 rounded-full object-cover"
              />
            ) : (
              <FiUser
                size={17}
                className="text-neutral-700 dark:text-white/70"
              />
            )}
          </button>
          {isExpanded && (
            <span className="text-sm font-medium text-neutral-700 dark:text-white/80 truncate">
              {userData?.name || "Account"}
            </span>
          )}
        </div>
      </aside>
    </>
  );
}
