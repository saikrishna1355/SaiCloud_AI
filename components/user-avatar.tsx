'use client';
import { useState } from 'react';

export default function UserAvatar({
  name,
  image,
  small = false,
}: {
  name?: string;
  image?: string;
  small?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className={`avatar${small ? ' small-avatar' : ''}`}>
      {image && failed !== image ? (
        <img
          src={image}
          alt={`${name || 'User'} profile picture`}
          referrerPolicy="no-referrer"
          onError={() => setFailed(image)}
        />
      ) : (
        name?.trim().charAt(0).toUpperCase() || 'S'
      )}
    </span>
  );
}
