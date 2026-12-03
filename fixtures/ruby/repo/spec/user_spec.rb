require_relative "../app/models/user"

class UserTest
  def test_save
    u = User.new("test")
    u.save
  end
end
