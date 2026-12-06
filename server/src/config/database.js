import dns from "dns";
import mongoose from "mongoose";

const connectDB = async () => {
  try {
    await mongoose.connect(process.env.DATABASE_URL, {
      serverSelectionTimeoutMS: 10000,
    });
  } catch (err) {
    // Some Windows / local router DNS resolvers reject MongoDB SRV queries (EBADRESP / ECONNREFUSED);
    // retry cleanly with public DNS fallback without failing local startup.
    if (
      err?.code === "EBADRESP" ||
      err?.code === "ECONNREFUSED" ||
      err?.code === "ETIMEOUT" ||
      /querySrv/i.test(err?.message || "")
    ) {
      dns.setServers(["8.8.8.8", "1.1.1.1"]);
      await mongoose.connect(process.env.DATABASE_URL, {
        serverSelectionTimeoutMS: 10000,
      });
    } else {
      throw err;
    }
  }
  console.log("Connection successful to the database");
};

export default connectDB;