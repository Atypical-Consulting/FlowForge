import { useEffect, useState } from "react";
import { usePreferencesStore } from "../../../core/stores/domain/preferences";
import { cachedGravatarUrl, getGravatarUrl } from "../lib/gravatar";

interface GravatarAvatarProps {
  email: string;
  name: string;
  size?: "xs" | "sm" | "md";
  className?: string;
}

const SIZE_CLASSES = {
  xs: "h-4.5 w-4.5 text-[9px]",
  sm: "h-6 w-6 text-[10px]",
  md: "h-8 w-8 text-xs",
} as const;

const SIZE_PX = { xs: 18, sm: 24, md: 32 } as const;

export function GravatarAvatar({
  email,
  name,
  size = "sm",
  className = "",
}: GravatarAvatarProps) {
  const isAllowed = usePreferencesStore(
    (s) => s.settingsData.appearance.authorPictures,
  );
  const [address, setUrl] = useState(() =>
    cachedGravatarUrl(email, SIZE_PX[size] * 2),
  );
  const url = isAllowed ? address : null;
  // With its address: another author may take the place of this one.
  const [loaded, setLoaded] = useState<{ url: string; isShown: boolean }>();
  const isLoaded = loaded?.url === url;

  useEffect(() => {
    let cancelled = false;
    getGravatarUrl(email, SIZE_PX[size] * 2).then((u) => {
      if (!cancelled) setUrl(u);
    });
    return () => {
      cancelled = true;
    };
  }, [email, size]);

  const sizeClass = SIZE_CLASSES[size];
  const initials = name.charAt(0).toUpperCase();

  return (
    <span
      className={`${sizeClass} relative flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-ctp-surface1 font-medium text-ctp-text ${className}`}
      title={name}
      role="img"
      aria-label={`Avatar for ${name}`}
    >
      {/* Until the picture is there, and when there is none */}
      {!(isLoaded && loaded?.isShown) && initials}
      {url && !(isLoaded && !loaded?.isShown) && (
        <img
          src={url}
          alt=""
          className="absolute inset-0 size-full object-cover"
          onLoad={() => setLoaded({ url, isShown: true })}
          onError={() => setLoaded({ url, isShown: false })}
        />
      )}
    </span>
  );
}
