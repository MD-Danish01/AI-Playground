"use client";
import {
  FiPlus,
  FiMenu,
  FiUser,
  FiTrash2,
  FiLogOut,
  FiX,
  FiSun,
  FiMoon,
  FiMonitor,
} from "react-icons/fi";
import { useEffect, useState } from "react";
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
  const { collapsed, onToggle, chatId, titleChanged } = props;
  const router = useRouter();
  const [resent, setresent] = useState(() => cachedRecentChats || []);
  const [showAccountCard, setShowAccountCard] = useState(false);
  const [userData, setUserData] = useState(() => cachedUserData || {});
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [isCreatingChat, setIsCreatingChat] = useState(false);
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
      setresent((prev) => prev.filter((chat) => chat._id !== chatId));
      //reload the page
      window.location.reload();
    } catch (error) {
      console.error("Error deleting chat:", error);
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
          onClick={() => setMobileDrawerOpen(false)}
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
            onClick={onToggle}
            className="hidden md:inline-block p-2 rounded-lg text-neutral-600 hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white transition-colors"
            aria-label="Toggle sidebar"
          >
            <FiMenu size={20} />
          </button>
          {/* Close button for mobile */}
          <button
            onClick={() => setMobileDrawerOpen(false)}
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
              {resent.map((chat, index) => {
                if (chat.chatName === "New Chat") return null;
                const isActive = chat._id === chatId;
                return (
                  <Link
                    href={`/chat/${chat._id}`}
                    key={index}
                    onClick={() => setMobileDrawerOpen(false)}
                  >
                    <div
                      className={`items-center justify-between rounded-lg text-sm cursor-pointer transition-colors truncate flex ${
                        isActive
                          ? "bg-neutral-200/80 text-neutral-950 font-medium dark:bg-white/10 dark:text-white"
                          : "text-neutral-700 hover:bg-neutral-200/60 dark:text-white/70 dark:hover:bg-white/5"
                      }`}
                    >
                      <div className="flex flex-col min-w-[70%] py-2.5 px-3 truncate">
                        <span className="text-ellipsis overflow-hidden">
                          {chat.chatName}
                        </span>
                        <span className="text-xs text-neutral-500 dark:text-white/45 mt-0.5">
                          {new Date(chat.createdAt).toLocaleDateString(
                            "en-US",
                            {
                              month: "short",
                              day: "numeric",
                              year: "2-digit",
                            },
                          )}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleDeleteChat(chat._id);
                        }}
                        aria-label="Delete chat"
                        className="text-neutral-400 hover:text-red-600 dark:text-white/50 dark:hover:text-red-400 transition-colors px-2.5 py-2"
                      >
                        <FiTrash2 size={16} />
                      </button>
                    </div>
                  </Link>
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
