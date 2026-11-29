import { signIn } from "@/auth";
import Image from "next/image";

const Login = () => {
  return (
    <form
      className="mx-auto items-center justify-center h-screen w-full flex bg-white text-neutral-900 dark:bg-[#1F2020] dark:text-white transition-colors"
      action={async () => {
        "use server";
        await signIn("google", { redirectTo: "/api/chat/new" });
      }}
    >
      <button
        className="bg-white hover:bg-neutral-50 text-neutral-900 border border-neutral-200 dark:border-white/10 shadow-sm text-lg font-medium py-3 px-7 rounded-xl flex items-center gap-3 transition-colors cursor-pointer"
        type="submit"
      >
        <Image src="/google.png" alt="Google Icon" width={24} height={24} />
        Signin with Google
      </button>
    </form>
  );
};

export default Login;
