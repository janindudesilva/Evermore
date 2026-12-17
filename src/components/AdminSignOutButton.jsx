import { useAuth } from "../context/AuthContext";

export default function AdminSignOutButton() {
  const { logout } = useAuth();

  return (
    <button type="button" onClick={logout}
      className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-full border border-line bg-paper px-4 py-2 text-sm font-medium text-moss hover:border-moss hover:bg-moss-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss">
      Sign out
    </button>
  );
}
