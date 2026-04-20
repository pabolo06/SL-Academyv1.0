import { ImageResponse } from 'next/og';

export const size = { width: 32, height: 32 };
export const contentType = 'image/png';

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: 32,
          height: 32,
          borderRadius: 6,
          background: '#041329',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#E9C349',
          fontFamily: 'Arial, sans-serif',
          fontWeight: 900,
          fontSize: 20,
        }}
      >
        S
      </div>
    ),
    { ...size }
  );
}
