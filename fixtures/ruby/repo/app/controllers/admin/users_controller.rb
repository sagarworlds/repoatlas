require "json"
require_relative "../../models/user"

module Admin
  class UsersController
    def index
      created = User.create("ada")
      u = User.new("bob")
      u.save
      u.display_label
      AuthService.verify(u)
      local_val = 42
      local_val
      missing_ruby_call
    end
  end
end
