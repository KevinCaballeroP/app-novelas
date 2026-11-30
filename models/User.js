import mongoose from "mongoose";

const UserSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    unique: true,
  },
  password: {
    type: String,
    required: true,
  },
  // Nombre público de autor (opcional). Si falta, no se muestra ningún autor:
  // el usuario de acceso nunca se publica.
  displayName: {
    type: String,
    trim: true,
    maxlength: 80,
  },
});

// Evita recompilar el modelo en Hot Reload
export default mongoose.models.User || mongoose.model("User", UserSchema);
