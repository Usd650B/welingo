import { ImageResponse } from "next/og";

export const alt = "WeLingo — Different languages. No barriers.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "#FFFFFF",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 84px",
          color: "#171717",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
          <div
            style={{
              width: "44px",
              height: "44px",
              borderRadius: "12px",
              background: "#568203",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#FFFFFF",
              fontSize: "24px",
              fontWeight: 700,
            }}
          >
            W
          </div>
          <span
            style={{
              fontSize: "30px",
              fontWeight: 600,
              letterSpacing: "-0.03em",
              color: "#171717",
            }}
          >
            WeLingo
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <div
            style={{
              fontSize: "20px",
              fontWeight: 600,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "#568203",
            }}
          >
            One conversation. Many languages.
          </div>
          <div
            style={{
              fontSize: "66px",
              fontWeight: 700,
              lineHeight: 1.06,
              letterSpacing: "-0.04em",
              color: "#171717",
              maxWidth: "880px",
            }}
          >
            Different languages. No barriers.
          </div>
          <div
            style={{
              fontSize: "26px",
              lineHeight: 1.45,
              color: "#676767",
              maxWidth: "800px",
            }}
          >
            Speak your language. Hear theirs in yours. Connect with anyone
            through a simple QR code.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid #E5E5E5",
            paddingTop: "24px",
            fontSize: "20px",
            color: "#676767",
          }}
        >
          <span>Kiswahili · English · French · Arabic · Portuguese</span>
          <span style={{ color: "#568203", fontWeight: 600 }}>
            Free registration · Paid translation
          </span>
        </div>
      </div>
    ),
    { ...size }
  );
}
