import { useEffect, useState, type ComponentProps } from "react";

// A screen reader announces what is put into a live region it already knows, and may skip one that arrives
// full, so the region renders empty and its text follows once a frame has gone out with it.
export function Alert({ children, ...rest }: ComponentProps<"p">) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setLate(true));
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, []);
  return (
    <p {...rest} role="alert">
      {late && children}
    </p>
  );
}
