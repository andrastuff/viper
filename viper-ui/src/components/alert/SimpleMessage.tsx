"use client";

import React, { useEffect, useState } from "react";

interface MessageProps {
  message?: string;
  type?: "success" | "error"; // Define the type
}

const Message: React.FC<MessageProps> = ({ message = "An error occurred", type = "error" }) => {
  const [visible, setVisible] = useState(true); // State to track visibility

  useEffect(() => {
    const timer = setTimeout(() => {
      setVisible(false); // Hide after 1.5 seconds
    }, 2000);

    return () => clearTimeout(timer); // Cleanup on unmount
  }, []);

  if (!visible) return null; // Hide component when state is false

  const bgColor = type === "success" ? "online-message bg-green-dark online-message-active" : "offline-message bg-red-dark offline-message-active";

  return (
    <p className={`${bgColor} color-white p-1 text-center small font-10`}>
      {message}
    </p>
  );
};

export default Message;

