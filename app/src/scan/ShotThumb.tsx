// A small picture of a room photo already taken.

import {useEffect, useState} from 'react';

export function ShotThumb({photo}: {photo: Blob}) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const made = URL.createObjectURL(photo);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [photo]);
  return url ? <img src={url} alt="" /> : null;
}
