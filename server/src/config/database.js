import mongoose from "mongoose";

const connectDB = async () => {
  await mongoose.connect(process.env.DATABASE_URL, {
    serverSelectionTimeoutMS: 10000,
  });
  console.log("Connection successful to the database");
};

export default connectDB;