import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import AdminSignOutButton from "../components/AdminSignOutButton";
import { useAuth } from "../context/AuthContext";

const inputClass = "w-full rounded-xl border border-line bg-paper px-3 py-2 text-sm read-only:bg-card";

export default function AdminProfile() {
  const { user, loading, updateProfile } = useAuth();
  if (loading) return <p className="p-6 text-ink-soft" role="status">Loading profile…</p>;
  if (!user) return <Navigate to="/sign-in" replace />;
  if (user.role !== "admin") return <Navigate to="/account" replace />;
  return <ProfileForm key={user._id} user={user} updateProfile={updateProfile} />;
}

function ProfileForm({ user, updateProfile }) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  async function save(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = data.get("name").trim();
    if (!name) return setMessage({ text: "Enter your name.", error: true });
    setSaving(true);
    setMessage(null);
    try {
      await updateProfile({
        name,
        phone: data.get("phone"),
        address: { line1: data.get("line1"), city: data.get("city"), postalCode: data.get("postalCode") },
      });
      setMessage({ text: "Profile saved." });
    } catch (error) {
      setMessage({ text: error.message || "Could not save your profile.", error: true });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold">Admin Profile</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/admin" className="rounded-full border border-line bg-card px-4 py-2 text-sm hover:border-gold">Store Management</Link>
          <AdminSignOutButton />
        </div>
      </div>
      <form onSubmit={save} className="rounded-2xl border border-line bg-card p-5 shadow-xs sm:p-7">
        <fieldset disabled={saving} className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" name="name" value={user.name} required />
          <Field label="Email" name="email" value={user.email} readOnly />
          <Field label="Role" name="role" value="Administrator" readOnly />
          <Field label="Phone" name="phone" value={user.phone} type="tel" />
          <Field label="Address" name="line1" value={user.address?.line1} />
          <Field label="City" name="city" value={user.address?.city} />
          <Field label="Postal code" name="postalCode" value={user.address?.postalCode} />
        </fieldset>
        {message && <p role={message.error ? "alert" : "status"} className={`mt-4 text-sm ${message.error ? "text-wine" : "text-moss"}`}>{message.text}</p>}
        <button type="submit" disabled={saving} className="mt-5 rounded-full bg-moss px-5 py-2.5 text-sm font-medium text-paper disabled:opacity-50">
          {saving ? "Saving…" : "Save profile"}
        </button>
      </form>
    </div>
  );
}

function Field({ label, name, value = "", type = "text", readOnly = false, required = false }) {
  return (
    <label className="block text-sm font-medium">
      <span className="mb-1 block">{label}</span>
      <input name={name} type={type} defaultValue={value} readOnly={readOnly} required={required} className={inputClass} />
    </label>
  );
}
