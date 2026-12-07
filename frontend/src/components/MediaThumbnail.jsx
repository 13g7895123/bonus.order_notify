import React, { useState } from 'react';
import { Film, ImageOff, Play } from 'lucide-react';

/**
 * Renders a media preview thumbnail with an automatic fallback icon when
 * the URL is missing or fails to load (e.g., deleted media in historical logs).
 */
const MediaThumbnail = ({
    src,
    type = 'image',
    alt = '媒體縮圖',
    size = 48,
    borderRadius = '6px',
    fallbackTitle = '縮圖無法載入（檔案可能已移除）',
    style = {},
}) => {
    const [failedSrc, setFailedSrc] = useState(null);
    const isVideo = type === 'video';
    const isFailed = !src || failedSrc === src;

    const iconSize = Math.max(16, Math.round(size * 0.4));
    const badgeSize = Math.max(18, Math.round(size * 0.42));

    return (
        <div
            title={isFailed ? fallbackTitle : alt}
            style={{
                position: 'relative',
                width: `${size}px`,
                height: `${size}px`,
                borderRadius,
                overflow: 'hidden',
                backgroundColor: isFailed ? 'rgba(148, 163, 184, 0.1)' : 'var(--bg-secondary)',
                border: '1px solid var(--border-color)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                ...style,
            }}
        >
            {isFailed ? (
                <div style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--text-secondary)',
                    gap: '2px',
                    opacity: 0.75,
                }}>
                    {isVideo ? <Film size={iconSize} /> : <ImageOff size={iconSize} />}
                </div>
            ) : (
                <>
                    <img
                        src={src}
                        alt={alt}
                        onError={() => setFailedSrc(src)}
                        style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'cover',
                            display: 'block',
                        }}
                    />
                    {isVideo && (
                        <div style={{
                            position: 'absolute',
                            inset: 0,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: 'rgba(15, 23, 42, 0.35)',
                        }}>
                            <div style={{
                                width: `${badgeSize}px`,
                                height: `${badgeSize}px`,
                                borderRadius: '50%',
                                backgroundColor: 'rgba(0, 0, 0, 0.72)',
                                border: '1px solid rgba(255, 255, 255, 0.6)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'white',
                            }}>
                                <Play size={Math.max(9, Math.round(size * 0.2))} fill="white" />
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    );
};

export default MediaThumbnail;
